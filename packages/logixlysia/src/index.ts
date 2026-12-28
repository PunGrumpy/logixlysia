import { AsyncLocalStorage } from 'node:async_hooks'
import { types } from 'node:util'
import { Elysia } from 'elysia'
import { resolveOptions, validateTimeoutMs } from './config/resolve-options'
import {
  applyRequestEnrichers,
  applyResponseEnrichers,
  resolveEnrichers
} from './context/enrich'
import { LINE_SETTLED } from './context/line-settled'
import { createRequestContextStore, keyOf } from './context/request-context'
import { REQUEST_LOGGER } from './context/request-logger'
import {
  currentRequest,
  findRequest,
  isWrapOnly,
  markUpgraded,
  openRequest,
  startRequest
} from './context/shared-request'
import type {
  ChosenRequestId,
  InstanceRecord,
  ResponseSet,
  SharedRequest,
  Visit
} from './context/shared-request'
import {
  assertForkArguments,
  loggerStorage,
  noopRequestLogger,
  recordStorageMode
} from './context/storage'
import { startServer } from './extensions'
import { platformWaitUntil } from './helpers/platform-wait-until'
import {
  bodyOf,
  fileAnswer,
  givenHeaders,
  holdsStoredBody,
  isBodiless,
  withoutPath
} from './helpers/served-file'
import {
  getStatusCode,
  asStatusResponse,
  errorStatus,
  levelForStatus,
  sendableStatus,
  unwrapStatus
} from './helpers/status'
import type {
  LogFields,
  LogixlysiaStore,
  LogLevel,
  Options,
  RequestScopedLogger,
  StoreData
} from './interfaces'
import { createPluginLogger } from './logger'
import {
  isExcludedRequest,
  isSuppressed,
  loggedRequest,
  resolveSinks
} from './logger/emit'
import {
  getOrCreateRequestId,
  resolveRequestIdConfig
} from './middleware/request-id'
import type { ResolvedRequestIdConfig } from './middleware/request-id'
import { closeTransports } from './output'
import { closeAllFileSinks } from './output/file-sink'
import {
  afterResponseHooks,
  flushAll,
  flushedAfterHooks,
  holdFlushes,
  shutdownWithin,
  startDeadline
} from './output/shutdown'
import { resolveAccessLineFilter } from './sampling/access-line'
import { elapsedMs } from './utils/duration'
import { normalizeLoggedError } from './utils/error'
import { catchRejection } from './utils/hook'
import { isObject, isResponse } from './utils/is-record'
import { replaceMethods, watchIterator } from './utils/iterator'
import { createErrorReporter, reportFormatError } from './utils/report'
import { parseRequestUrlOnce } from './utils/request-url'
import { settle } from './utils/settle'
import { syntheticRequest } from './utils/synthetic-request'
import { createWsHandlerWrapper, isLoggedFailure } from './websocket/wrap-ws'

/**
 * Empty singleton slots must not use `Record<string, never>`: intersecting that with Elysia's `Context`
 * makes every key (including `store`) become `never` because each key is merged with `never`.
 */
export interface EmptyElysiaSlot {
  readonly __logixlysiaEmpty?: never
}

const DEFAULT_STATUS = 200
const NO_CONTENT_STATUS = 204
const SWITCHING_PROTOCOLS_STATUS = 101
const REDIRECT_STATUS = 300
const CLIENT_ERROR_STATUS = 400
const SERVER_ERROR_STATUS = 500
const reportWaitUntilError = createErrorReporter('shutdown', 'waitUntil failed')

/** Elysia 1.x answers an `Error` that a hook returns as a failure, and 2.x throws it. */
const returnedError = (returned: unknown): Error | undefined => {
  try {
    const body = unwrapStatus(returned)
    return body instanceof Error ? body : undefined
  } catch {
    // A revoked Proxy is not one.
  }
}

const toResponseStatuses = new WeakMap<Error, number | undefined>()

const keepToResponseStatus = async (
  error: Error,
  answer: unknown
): Promise<void> => {
  const given = types.isPromise(answer) ? await answer : answer
  toResponseStatuses.set(
    error,
    isResponse(given)
      ? sendableStatus(given.status)
      : asStatusResponse(given)?.code
  )
}

/**
 * Elysia calls the `toResponse()` of a returned error after the last hook that
 * could see the answer, and it must not run twice.
 */
const followToResponse = (error: Error): void => {
  const toResponse: unknown = Reflect.get(error, 'toResponse')
  if (typeof toResponse !== 'function' || toResponseStatuses.has(error)) {
    return
  }
  toResponseStatuses.set(error, undefined)
  Reflect.defineProperty(error, 'toResponse', {
    configurable: true,
    value: (...args: unknown[]): unknown => {
      const answer: unknown = Reflect.apply(toResponse, error, args)
      settle(keepToResponseStatus(error, answer))
      return answer
    },
    writable: true
  })
}

const returnedErrorStatus = (error: Error, status: number): number => {
  if (typeof Reflect.get(error, 'toResponse') === 'function') {
    return toResponseStatuses.get(error) ?? status
  }
  return status === DEFAULT_STATUS ? SERVER_ERROR_STATUS : status
}

/**
 * The status the client actually sees. A `status()` result carries its own
 * code. A returned `Response` keeps its own status unless that is 200, in
 * which case `set.status` applies, as in Elysia's `mergeStatus`. Otherwise
 * Elysia sends `set.status`, which stays 200 unless a handler assigned one.
 */
const resolveHandledStatus = (
  setStatus: unknown,
  response?: unknown
): number => {
  const statusResponse = asStatusResponse(response)
  const error = returnedError(response)
  if (statusResponse && !error) {
    return statusResponse.code
  }

  if (isResponse(response) && response.status !== DEFAULT_STATUS) {
    return sendableStatus(response.status)
  }

  const status = sendableStatus(
    getStatusCode(
      statusResponse?.code ??
        (setStatus === undefined ? DEFAULT_STATUS : setStatus)
    )
  )
  return error ? returnedErrorStatus(error, status) : status
}

/**
 * The status of a failed request, where no hook has seen the answer. With
 * `aot: false` an error hook that waits for something can still be running. The
 * status is then the one that Elysia 1.x sends if that hook does not answer: a
 * 500 for a thrown `status()` too.
 */
const statusAfterError = (
  { error, shared }: RequestRecord,
  set: ResponseSet
): number => {
  const status = resolveHandledStatus(set.status)
  if (error === undefined || !shared.isDynamic || status >= REDIRECT_STATUS) {
    return status
  }
  return asStatusResponse(error) ? SERVER_ERROR_STATUS : errorStatus(error)
}

/** What the client got, as far as the last hook can tell. */
const answerSeen = (
  record: RequestRecord,
  set: ResponseSet,
  response: unknown,
  responseValue: unknown
): { headers?: Headers; status: number } => {
  const { error } = record
  const answered = responseValue ?? response
  if (error !== undefined && answered === undefined) {
    return { status: statusAfterError(record, set) }
  }
  const status = resolveHandledStatus(set.status, returnedError(answered))
  // After an error, `responseValue` can be a Response the client never got.
  // With `aot: false` there is only `response`, the one the client got.
  const isSent = error === undefined || responseValue === undefined
  try {
    if (isSent && isResponse(answered)) {
      return {
        headers: answered.headers,
        status:
          status === DEFAULT_STATUS ? sendableStatus(answered.status) : status
      }
    }
  } catch {
    // A class of the app whose getters throw.
  }
  return { status }
}

/**
 * On what a wrap returns, the same for a dispatch that has started: Elysia 2 can
 * run the wraps of several instances, one inside the other.
 */
const VISIT = Symbol('logixlysia.visit')

interface Fetch {
  (request: Request, server: unknown): unknown
  [VISIT]?: Visit
}

/**
 * The state in which each instance of an app leaves its name. Elysia merges the
 * state of every module into one, and its first `onRequest` hook can read it.
 */
const INSTANCES = '~logixlysia'

let instanceCount = 0

/** Whether another instance on the app can write the line of a wrapped request. */
const isContested = ({
  seenByWrap,
  shared: { instances = {}, set }
}: RequestRecord): boolean =>
  seenByWrap && set !== undefined && Object.keys(instances).length > 1

/** The request in a call of `server.upgrade`, which runs the `open` hook of the socket. */
let upgrading: unknown

/**
 * Records each request the server upgrades to a WebSocket. After an upgrade
 * Elysia hands Bun a placeholder response that carries 200, while the client
 * got 101.
 */
const trackUpgrades = (server: unknown): void => {
  if (!isObject(server) || typeof server.upgrade !== 'function') {
    return
  }
  const { upgrade: original } = server
  Reflect.set(
    server,
    'upgrade',
    function upgrade(this: unknown, ...args: unknown[]): unknown {
      const [request] = args
      upgrading = request
      try {
        const upgraded: unknown = Reflect.apply(original, this, args)
        if (upgraded === true && request instanceof Request) {
          markUpgraded(request)
        }
        return upgraded
      } finally {
        upgrading = undefined
      }
    }
  )
}

/** The id another instance in this dispatch already chose for the header name. */
const findRequestId = (
  { requestIds }: SharedRequest,
  config: ResolvedRequestIdConfig
): ChosenRequestId | undefined => {
  const name = config.header.toLowerCase()
  return requestIds?.find(({ header }) => header.toLowerCase() === name)
}

/** That one, else one this instance chooses now under its own header key. */
const chooseRequestId = (
  request: Request,
  shared: SharedRequest,
  config: ResolvedRequestIdConfig
): ChosenRequestId => {
  const existing = findRequestId(shared, config)
  if (existing) {
    return existing
  }
  const choice: ChosenRequestId = {
    header: config.header,
    id: getOrCreateRequestId(request, config),
    isStamped: false
  }
  shared.requestIds ??= []
  shared.requestIds.push(choice)
  return choice
}

/** The id in `set.headers`, which can be a `Headers` of the app. */
const heldRequestId = (
  headers: ResponseSet['headers'] | Headers | undefined,
  { header }: ChosenRequestId
): number | string | undefined =>
  headers instanceof Headers
    ? (headers.get(header) ?? undefined)
    : headers?.[header]

/** On a copy, because an app may assign one object from every request. */
const withRequestId = (
  headers: ResponseSet['headers'],
  { header, isStamped }: ChosenRequestId,
  id: number | string
): ResponseSet['headers'] | Headers => {
  if (headers instanceof Headers) {
    const copy = new Headers(headers)
    copy.set(header, `${id}`)
    return copy
  }
  const copy = { ...headers }
  return Object.defineProperty(copy, header, {
    configurable: true,
    enumerable: !isStamped || Object.keys(copy).length > 0,
    value: id,
    writable: true
  })
}

/**
 * The request ids that a headers object shows, all of one dispatch. One that
 * hides an id has no entry: no app hides its own, so the id is that of a
 * request.
 */
const shownIds = new WeakMap<
  ResponseSet['headers'],
  SharedRequest['requestIds']
>()

/** Those of another dispatch, when the app shares the object. */
const idsLeftIn = (
  headers: ResponseSet['headers'],
  { requestIds }: SharedRequest
): SharedRequest['requestIds'] => {
  const ids = shownIds.get(headers)
  return ids === requestIds ? undefined : ids
}

/**
 * Puts the request id on `set.headers` as the request starts. In place, because
 * a hook may have kept the object to add a header later. On a copy when it is
 * a `Headers`, or an object that holds the id of another request because the
 * app shares it. The copy of a frozen object is frozen, so that a later write
 * to it fails as it does without the plugin.
 */
const addRequestIdHeader = (
  shared: SharedRequest,
  set: ResponseSet,
  choice: ChosenRequestId
): void => {
  const { headers } = set
  const { header, id, isStamped } = choice
  const written = headers?.[header]
  const left = idsLeftIn(headers, shared)
  if (left) {
    shared.leftover = headers
  } else if (written === id) {
    return
  }
  const names = Object.keys(headers ?? {})
  const isShown = !isStamped || names.length > 0
  if (
    headers &&
    !left &&
    (written === undefined || names.includes(header)) &&
    !(headers instanceof Headers) &&
    Reflect.defineProperty(headers, header, {
      configurable: true,
      enumerable: isShown,
      value: id,
      writable: true
    })
  ) {
    if (isShown) {
      shownIds.set(headers, shared.requestIds)
    }
    return
  }
  const copy = withRequestId(headers, choice, id)
  for (const { header: name } of left ?? []) {
    if (name !== header) {
      Reflect.deleteProperty(copy, name)
    }
  }
  Reflect.set(
    set,
    'headers',
    Object.isFrozen(headers) ? Object.freeze(copy) : copy
  )
}

/** In place of what Elysia made an answer of, when no hook of ours saw that. */
const UNSEEN = Symbol('unseen')

/** What Elysia made the answer of, out of the `status()` it can be in. */
const answeredWith = ({ context, contextError }: SharedRequest): unknown =>
  // The answer to an error is not in there.
  context === undefined || context.error !== contextError
    ? UNSEEN
    : unwrapStatus(context.responseValue)

/** What a promise gave. One that is still open is not what Elysia sent. */
const peek = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    return unwrapStatus(await Promise.race([promise, UNSEEN]))
  } catch {
    return UNSEEN
  }
}

/**
 * Whether Elysia makes a new `Response` of `answered` for each request. A look
 * at the body can tell this too, but on Bun it can take longer than all else
 * the id needs.
 */
const isMadeAnew = (answered: unknown): boolean =>
  answered !== UNSEEN &&
  (Object(answered) !== answered ||
    answered instanceof Blob ||
    answered instanceof ReadableStream ||
    isIterator(answered))

/**
 * Whether an answer shows the id of an earlier request, out of a headers object
 * that the requests of the app share. A hook of ours may not have seen a handler
 * assign that object, or a copy of it.
 */
const showsOldId = (
  { requestId, shared }: RequestRecord,
  written: string
): boolean => {
  const { set } = shared
  if (!requestId || !set) {
    return false
  }
  const { headers } = set
  const old = heldRequestId(
    idsLeftIn(headers, shared) ? headers : shared.leftover,
    requestId
  )
  return old !== undefined && written === `${old}`
}

/**
 * Puts the request id on the response when `set.headers` hides it. With a header
 * in there Elysia builds each `Response` of the app anew. The new one has no
 * content type if the app gave none, forgets where a part of a file ends, and
 * has a proxied body read as text. The value is the one in `set.headers`, which
 * a handler can have changed or removed.
 *
 * An app can answer every request with one `Response`. An id written into it
 * would go out with every later answer that Elysia builds from it, so one
 * without a body is copied. A body can be sent once, so any other `Response`
 * gets the id itself. One in `stamped` has the id of a request already: it is
 * sent again, or the app got it from its own `handle()`.
 */
const withRequestIdHeader = (
  record: RequestRecord,
  answered: unknown,
  response: unknown,
  stamped: WeakSet<object>
): unknown => {
  const { requestId, setHeaders } = record
  const id = requestId && heldRequestId(setHeaders, requestId)
  if (!requestId || id === undefined || !isResponse(response)) {
    return response
  }
  const { header } = requestId
  const stamp = (answer: Response): Response => {
    answer.headers.set(header, `${id}`)
    stamped.add(answer)
    return answer
  }
  try {
    if (stamped.has(response)) {
      return stamp(bodyOf(response) === 'stream' ? response : response.clone())
    }
    // What Elysia builds from a stamped one has the id of an earlier request.
    if (!stamped.has(answered as object)) {
      const written = response.headers.get(header)
      if (written !== null && !showsOldId(record, written)) {
        // Elysia wrote it there, when `set.headers` shows it.
        if (written === `${id}`) {
          stamped.add(response)
        }
        return response
      }
      if (!isMadeAnew(answered) && isBodiless(response)) {
        return stamp(new Response(null, response))
      }
    }
    return stamp(response)
  } catch {
    // On Node the headers of a `fetch()` response cannot be changed.
  }
  try {
    return stamp(new Response(response.body, response))
  } catch {
    return response
  }
}

/**
 * The server sets `transfer-encoding` itself. When the answer of the app has it
 * and `set.headers` is not empty, Elysia reads the body as text and hides its
 * failure, and before 1.4 that can take Bun down.
 */
const dropTransferEncoding = (
  { headers }: ResponseSet,
  returned: unknown
): void => {
  if (
    process.versions.bun &&
    isResponse(returned) &&
    (headers instanceof Headers || Object.keys(headers ?? {}).length > 0) &&
    givenHeaders(returned).has('transfer-encoding')
  ) {
    returned.headers.delete('transfer-encoding')
  }
}

/** Shows a hidden id, so that Elysia builds a `Response` with it. */
const showRequestId = (
  { requestIds }: SharedRequest,
  { headers }: ResponseSet,
  { header }: ChosenRequestId
): void => {
  if (
    !Object.keys(headers).includes(header) &&
    Object.hasOwn(headers, header)
  ) {
    Reflect.defineProperty(headers, header, { enumerable: true })
    shownIds.set(headers, requestIds)
  }
}

/** Readies what a handler returned for Elysia and for the wrap. */
const readyAnswer = (
  { requestId, shared }: RequestRecord,
  set: ResponseSet,
  returned: unknown
): void => {
  if (requestId) {
    dropTransferEncoding(set, returned)
    if (isResponse(returned) && !(returned instanceof Response)) {
      // A server cannot send every one of these, but Elysia can read them.
      showRequestId(shared, set, requestId)
    }
  }
  if (shared.wrapper && isStoredEvents(returned, set.headers)) {
    storedEvents.add(returned as Response)
  }
}

/** For a promise that Elysia hands on. It reads what that gave after this. */
const readyLater = async (
  record: RequestRecord,
  set: ResponseSet,
  pending: Promise<unknown>
): Promise<void> => {
  try {
    readyAnswer(record, set, unwrapStatus(await pending))
  } catch {
    // Elysia answers for a handler that failed.
  }
}

/** Only with `aot: false` does Elysia 1.x still call `status` by its old name. */
const isDynamic = ({ context }: Pick<SharedRequest, 'context'>): boolean =>
  context?.status !== undefined && context.error === context.status

/** Lets the wrap see later what Elysia made the answer of, or what failed. */
const keepContext = (
  { shared }: RequestRecord,
  { context }: Pick<SharedRequest, 'context'>,
  contextError: unknown
): void => {
  if (shared.wrapper) {
    shared.context = context
    shared.contextError = contextError
  }
}

/**
 * Inside a flush handed to `waitUntil`, and in anything it starts, holds that
 * flush, `running` until it settles. `generation` is 0 for a flush started
 * outside any such flush, and one more for a flush started from inside one.
 */
const handOffFlushes = new AsyncLocalStorage<{
  generation: number
  running: boolean
}>()

/** Lines a flush's own descendants write past this generation get no flush. */
const LAST_LATE_FLUSH_GENERATION = 1

interface RequestRecord extends InstanceRecord {
  /** Lets another instance end it. */
  readonly finish: (
    request: Request,
    record: RequestRecord,
    status: number,
    responseHeaders?: Headers
  ) => void
  /** Lets another instance hand over the flush of its lines. */
  readonly handOff: (record: RequestRecord, line: Promise<void>) => void
  error?: unknown
  /**
   * The flush that delivers the final line. `waiting` is with `waitUntil` and
   * starts once that line is written. `started` leaves out any later line,
   * which needs a flush of its own.
   */
  finalFlush: 'due' | 'waiting' | 'started'
  /** The app logged through this instance during the request. */
  hasOwnLines: boolean
  readonly instance: string
  /** A hook of this instance saw what the handler returned. */
  isAnswered: boolean
  isSampled: boolean
  lateFlushQueued: boolean
  log?: RequestScopedLogger
  /** The promise a handler returned unawaited; the line waits for it. */
  pendingHandler?: Promise<unknown>
  phase: 'open' | 'streaming' | 'closed'
  requestId?: ChosenRequestId
  provisionalError?: Error
  scopeOpen: boolean
  seenByWrap: boolean
  /** The `set.headers` the scope opened with, the request id in it. */
  setHeaders?: ResponseSet['headers']
  streamHeaders?: Headers
  streamPulled: boolean
  streamStatus?: number
  waitUntil?: WaitUntil
}

const recordsOf = ({ records }: SharedRequest): RequestRecord[] =>
  Object.values(records) as RequestRecord[]

/**
 * Takes the dispatch's line, unless another instance took it first, which
 * then only finalizes its record.
 */
const claimLine = ({ instance, shared }: RequestRecord): void => {
  shared.owner ??= instance
}

/**
 * The one to write the line, for the hooks of an instance on the app. Elysia
 * runs these after an error in any route, also in one of a module that has an
 * instance of its own.
 */
const ownerOf = (record: RequestRecord): RequestRecord => {
  const { handlerRecord, routeRecord } = record.shared
  return (routeRecord ?? handlerRecord ?? record) as RequestRecord
}

/**
 * For the `line` that `owner` writes after the answer. Each instance has its own
 * transports, and one that wrote lines for the app needs a flush as well.
 */
const handOffLines = (owner: RequestRecord, line: Promise<void>): void => {
  for (const record of recordsOf(owner.shared)) {
    if (record === owner || record.hasOwnLines) {
      record.handOff(record, line)
    }
  }
}

/**
 * Called from the hooks that Elysia runs for the routes of this instance
 * alone, while the wrap of each instance sees every request of the app.
 */
const claimAmongWraps = (record: RequestRecord): void => {
  if (record.seenByWrap) {
    claimLine(record)
  }
}

/**
 * Ends a dispatch for the other instances that have no wrap to do so. They hold
 * the lines that the app wrote through them for tail sampling.
 */
const finishOthers = (
  request: Request,
  { error, shared }: RequestRecord,
  status: number
): void => {
  for (const other of recordsOf(shared)) {
    if (other.phase === 'open' && !other.seenByWrap) {
      other.error ??= error
      other.finish(request, other, status)
    }
  }
}

/**
 * Another instance can hold lines whose fate depends on the error, and Elysia
 * does not run its hook.
 */
const keepError = ({ shared }: RequestRecord, error: unknown): void => {
  for (const record of recordsOf(shared)) {
    if (record.phase !== 'closed') {
      record.error = error
    }
  }
}

const keepReturnedError = (
  { shared }: RequestRecord,
  returned: unknown
): void => {
  const error = returnedError(returned)
  if (error) {
    for (const record of recordsOf(shared)) {
      if (record.phase !== 'closed') {
        record.provisionalError = error
      }
    }
  }
}

const settleReturnedError = (record: RequestRecord, status: number): void => {
  if (status >= CLIENT_ERROR_STATUS) {
    record.error ??= record.provisionalError
  }
  record.provisionalError = undefined
}

/**
 * Whether a hook saw it before. Inside `guard()` Elysia runs the error hooks
 * twice, and with `aot: false` the last hook can run before one of them.
 */
const isSeenAgain = ({ shared }: RequestRecord, error: unknown): boolean => {
  const { lastError } = shared
  shared.lastError =
    Object(error) === error ? new WeakRef(error as object) : error
  return (
    error === (lastError instanceof WeakRef ? lastError.deref() : lastError)
  )
}

const rememberRoute = ({ shared }: RequestRecord, route: unknown): void => {
  if (typeof route === 'string' && route.length > 0) {
    shared.route = route
  }
}

/**
 * Puts the request ids on the headers object a handler assigned over the one
 * they were written to, each if the handler gave it none, and shows the one of
 * the instance in an object that got another header. The ids are those in the
 * old object, where the handler can have changed or removed them.
 */
const keepRequestIdHeader = (record: RequestRecord, set: ResponseSet): void => {
  const { requestId, setHeaders, shared } = record
  const { headers } = set
  if (setHeaders === headers) {
    if (requestId && Object.keys(headers).length > 0) {
      showRequestId(shared, set, requestId)
    }
    return
  }
  const isHeld = shownIds.has(headers)
  for (const choice of shared.requestIds ?? []) {
    const id = heldRequestId(setHeaders, choice)
    const given = writtenHeader(headers, choice.header.toLowerCase())
    const old = heldRequestId(shared.leftover, choice)
    if (id !== undefined && (isHeld || (given ?? old) === old)) {
      Reflect.set(set, 'headers', withRequestId(set.headers, choice, id))
    }
  }
  record.setHeaders = set.headers
}

/**
 * Whether what a request threw is an answer, a `Response` or a `status()`
 * result, which Elysia sends as the response and is not an error. Inspecting
 * a thrown value can itself throw (a getter on a hand-built object), and that
 * must never reach the request, so such a value counts as an error.
 */
const threwAnswer = (thrown: unknown): boolean => {
  try {
    return thrown instanceof Response || asStatusResponse(thrown) !== undefined
  } catch {
    return false
  }
}

/** `undefined` in a record means nothing failed, yet a stream can fail with it. */
const streamFailure = (thrown: unknown): unknown =>
  thrown === undefined
    ? new Error('The response stream failed with undefined')
    : thrown

const isSocketRequest = ({ headers }: Request): boolean =>
  headers.get('upgrade')?.toLowerCase() === 'websocket'

/** `missing` is the status the server sends when it gets no `Response`. */
const responseStatus = (response: unknown, missing: number): number =>
  isResponse(response) ? sendableStatus(response.status) : missing

/**
 * What `set.headers` has under a name, given in lower case. An app can assign a
 * `Headers` to it. Of two spellings Elysia puts the last on a `Response`.
 */
const writtenHeader = (
  headers: ResponseSet['headers'] | Headers | undefined,
  name: string
): unknown =>
  !headers || headers instanceof Headers
    ? headers?.get(name)
    : Object.entries(headers).findLast(
        ([key]) => key.toLowerCase() === name
      )?.[1]

/** Set by the AI SDK's `toUIMessageStreamResponse()`. */
const UI_MESSAGE_STREAM_HEADER = 'x-vercel-ai-ui-message-stream'

/**
 * Every `Response` over a file or bytes that a handler returned as a stream of
 * events. Elysia can build a new one from it, which has a stream.
 */
const storedEvents = new WeakSet<Response>()

/** What the client gets: Elysia adds what only `setHeaders` has. */
const sentHeader = (
  name: string,
  headers: Headers,
  setHeaders: ResponseSet['headers'] | Headers | undefined
): unknown => headers.get(name) ?? writtenHeader(setHeaders, name)

/** Whether a response with these headers is sent as a live stream of events. */
const isLive = (
  headers: Headers,
  setHeaders?: ResponseSet['headers'] | Headers
): boolean => {
  const type = String(
    sentHeader('content-type', headers, setHeaders)
  ).toLowerCase()
  return (
    type.startsWith('text/event-stream') ||
    type.startsWith('application/x-ndjson') ||
    Boolean(sentHeader(UI_MESSAGE_STREAM_HEADER, headers, setHeaders))
  )
}

/**
 * The body of a response sent as a live stream of events, whose end is the
 * end of the request. A JSON or HTML response never matches, nor does a file
 * or text sent under one of these types. Their `body` is never read, so the
 * runtime still sends them as it does today. An encoded body is left alone
 * because re-wrapping it can hand the client decoded bytes. With `mayIterate`
 * a stream of any type counts, as Elysia may be reading an iterator for it.
 */
const liveStreamBody = (
  response: Response,
  mayIterate: boolean,
  answered: unknown
): ReadableStream<Uint8Array> | undefined => {
  const { headers } = response
  if (
    headers.has('content-encoding') ||
    !(mayIterate || isLive(headers)) ||
    storedEvents.has(answered as Response) ||
    holdsStoredBody(response)
  ) {
    return
  }
  const { body } = response
  return body && !body.locked ? body : undefined
}

/**
 * Whether `response` is surely what Elysia streams from an iterator. A later
 * hook can have read its first value and then answered with something else.
 */
const isIterated = (response: unknown): boolean =>
  !(response instanceof Response) || response.headers.has('transfer-encoding')

/**
 * Whether the iterator we follow is the body being sent. A recorded error means
 * Elysia failed to build the stream after its first pull and answered with an
 * error response instead. Bun makes the signal of a request when it is asked
 * for, which most requests can do without.
 */
const isBodyPulled = (
  request: Request,
  { error, phase, streamPulled }: RequestRecord
): boolean =>
  phase === 'streaming' &&
  streamPulled &&
  error === undefined &&
  !request.signal.aborted

/**
 * Whether Elysia streams an iterator that no hook of ours saw, as in an app that
 * mounts the plugin through a setup plugin. Only then is this header in `set`.
 */
const isUnseenStream = (
  { error, shared }: RequestRecord,
  answered: unknown
): boolean =>
  answered === UNSEEN &&
  error === undefined &&
  Reflect.has(shared.set?.headers ?? {}, 'transfer-encoding')

/** Whether what a handler returned belongs in `storedEvents`. */
const isStoredEvents = (
  returned: unknown,
  setHeaders: ResponseSet['headers']
): boolean => {
  if (!isResponse(returned)) {
    return false
  }
  const headers = givenHeaders(returned)
  if (!isLive(headers, setHeaders) || !holdsStoredBody(returned)) {
    return false
  }
  if (!headers.has('content-type')) {
    returned.headers.delete('content-type')
  }
  return true
}

/**
 * The headers of what a handler returned, before Elysia maps it. Next to a
 * request id Elysia builds a new `Response`, which has the type that Bun picks
 * for a file or a Blob only if it was read here. An app's own type goes first.
 */
const headersToMap = (
  returned: unknown,
  setHeaders: ResponseSet['headers']
): Headers | undefined => {
  if (!isResponse(returned)) {
    return
  }
  return writtenHeader(setHeaders, 'content-type')
    ? givenHeaders(returned)
    : returned.headers
}

/** For a later read: Bun takes the length out of a response as it sends it. */
const keptHeaders = (headers: Headers | undefined): Headers | undefined =>
  headers && new Headers(headers)

/**
 * Before 1.4, JavaScript that reads a `type: 'direct'` stream, which is also
 * the body of `new Response(asyncGenerator)`, can take Bun down: a stream that
 * waits hangs the process, and one that fails rejects a promise that nobody
 * can catch.
 */
const BREAKS_DIRECT_STREAMS =
  process.versions.bun !== undefined &&
  Bun.semver.satisfies(process.versions.bun, '<1.4.0')

const DIRECT_STREAM = new Error('Only Bun can read a direct stream')

const NoSink = function NoSink(): never {
  throw DIRECT_STREAM
}

/** What the plugin asks the server that its app started. */
interface StartedServer {
  requestIP?: (request: Request) => unknown
}

/**
 * Whether a server received `request`. A client of HTTP/1.0 can leave `host`
 * out. The URL is then only a path, which `new Request()` refuses, unless the
 * client sent a whole one.
 */
const isServed = (request: Request, server: StartedServer | null): boolean =>
  request.headers.has('host') ||
  request.url.startsWith('/') ||
  Boolean(server?.requestIP?.(request))

/**
 * A reader for `body`, or `undefined` when it is left to Bun, untouched. Only
 * a server can send a body that no JavaScript reads, so the answer to any other
 * request gets a reader. Nothing on a direct stream tells it from another one,
 * but Bun builds an `ArrayBufferSink` before anything else to start it.
 */
const readerOf = (
  body: ReadableStream<Uint8Array>,
  request: Request,
  server: StartedServer | null
): ReadableStreamDefaultReader<Uint8Array> | undefined => {
  if (!BREAKS_DIRECT_STREAMS || !isServed(request, server)) {
    return body.getReader()
  }
  const { ArrayBufferSink } = Bun
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  Reflect.set(Bun, 'ArrayBufferSink', NoSink)
  try {
    // `getReader()` forgets how to start a stream before it starts it, so a
    // direct one could not be read any more. `pipeTo()` does not. It starts
    // the stream, finds it locked by the reader taken here, and throws.
    body.pipeTo(new WritableStream(), {
      get preventCancel() {
        reader = new ReadableStreamDefaultReader(body)
        return true
      }
    })
  } catch (error) {
    if (error === DIRECT_STREAM) {
      reader?.releaseLock()
      return
    }
    if (!(error instanceof TypeError)) {
      throw error
    }
  } finally {
    Reflect.set(Bun, 'ArrayBufferSink', ArrayBufferSink)
  }
  return reader
}

/**
 * Whether Bun can send `chunk`. It ends the response at any other one, and
 * before 1.4 it neither reads nor cancels the stream after that.
 */
const isTextOrBytes = (chunk: unknown): boolean =>
  typeof chunk === 'string' ||
  types.isStringObject(chunk) ||
  types.isAnyArrayBuffer(chunk) ||
  ArrayBuffer.isView(chunk)

/**
 * Passes what `reader` gives through unchanged and calls `onEnd` when it ends,
 * fails or is cancelled, which can be more than once.
 */
const observeBody = (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onEnd: (thrown?: unknown) => void
): ReadableStream<Uint8Array> =>
  new ReadableStream<Uint8Array>({
    cancel: async reason => {
      try {
        await reader.cancel(reason)
      } finally {
        onEnd()
      }
    },
    pull: async controller => {
      let next: Awaited<ReturnType<typeof reader.read>>
      try {
        next = await reader.read()
      } catch (error) {
        onEnd(streamFailure(error))
        controller.error(error)
        return
      }
      if (next.done) {
        onEnd()
        controller.close()
        return
      }
      if (!isTextOrBytes(next.value)) {
        onEnd(
          new TypeError(
            `The response stream sent a chunk of type ${typeof next.value}, which is neither text nor bytes`
          )
        )
      }
      controller.enqueue(next.value)
    }
  })

type BodyIterator = AsyncIterator<unknown> | Iterator<unknown>

/** Elysia streams whatever has a `next()`. A getter of the app can throw. */
const isIterator = (value: unknown): value is BodyIterator => {
  try {
    return isObject(value) && typeof value.next === 'function'
  } catch {
    return false
  }
}

/**
 * Whether no other request can answer with this iterator. Elysia 2 hands the
 * hooks a branch of the generator, which is an object without a prototype.
 */
const isOneTimeBody = (value: BodyIterator): boolean =>
  types.isGeneratorObject(value) || Object.getPrototypeOf(value) === null

/**
 * The iterator one request gets of a body that can answer several. It keeps
 * the class and the marks of the body, such as the one of `sse(iterator)`, by
 * which Elysia tells how to send it.
 */
const ownIterator = (body: BodyIterator): object => {
  const own: object = Object.create(Object.getPrototypeOf(body), {
    ...Object.getOwnPropertyDescriptors(body),
    [Symbol.asyncIterator in body ? Symbol.asyncIterator : Symbol.iterator]: {
      value: () => own
    },
    next: {
      configurable: true,
      value: (...args: [] | [unknown]) => body.next(...args)
    },
    return: {
      configurable: true,
      value: (value?: unknown) => body.return?.(value) ?? { done: true }
    }
  })
  return own
}

/** Whose logger the body of a generator gets that was returned to the hooks. */
const bodyLoggers = new WeakMap<object, RequestScopedLogger>()

/**
 * Runs `finish` when the body ends, and when its client leaves: a source that
 * waits for its next value would otherwise get no line until that wait
 * settles, which may be never.
 */
const finishOnAbort = (
  { signal }: Request,
  finish: (thrown?: unknown) => void
): ((thrown?: unknown) => void) => {
  const onAbort = (): void => finish()
  signal.addEventListener('abort', onAbort)
  return thrown => {
    signal.removeEventListener('abort', onAbort)
    finish(thrown)
  }
}

/**
 * Explicit singleton without Elysia's `SingletonBase` `Record<string, unknown>` on decorator/derive/resolve so
 * merged `Context` and WebSocket `ws.data` keep precise keys after `.use(logixlysia())`.
 */
export interface LogixlysiaSingleton<TFields extends object = LogFields> {
  decorator: EmptyElysiaSlot
  derive: {
    log: RequestScopedLogger<TFields>
  }
  resolve: EmptyElysiaSlot
  store: LogixlysiaStore
}

export type Logixlysia<TFields extends object = LogFields> = Elysia<
  '',
  // @ts-expect-error — closed slots are correct at runtime and for merged `ws.data` inference.
  LogixlysiaSingleton<TFields>
>

export interface RunJobOptions {
  /**
   * `false` writes no final line when `fn` returns. A job that throws still
   * gets its error line, and lines `fn` logs itself are written as usual.
   * Default `true`.
   */
  successLine?: boolean
}

export type LogixlysiaPlugin<TFields extends object = LogFields> =
  Logixlysia<TFields> & {
    /**
     * Runs `fn` as a job outside any request and writes one final line for it
     * (method `JOB`, status 200, or 500 when `fn` throws) through every sink,
     * with the context accumulated by `log` or `useLogger()` inside. The
     * line is written even when `fn` logs its own lines, unless
     * `{ successLine: false }` is passed and `fn` returns. An error is logged
     * and then rethrown unchanged; otherwise the value `fn` returns is returned.
     */
    runJob: <T>(
      name: string,
      fn: (log: RequestScopedLogger<TFields>) => T | Promise<T>,
      options?: RunJobOptions
    ) => Promise<T>
    wrapWs: ReturnType<typeof createWsHandlerWrapper>
  }

const DEFAULT_FLUSH_TIMEOUT_MS = 5000

type WaitUntil = (promise: Promise<void>) => void

/**
 * The scope that lifts a plugin's hooks into the app that mounts it. Elysia
 * 1.x calls it `'scoped'` and promotes any other name to global; 2.x calls it
 * `'plugin'` and throws on `'scoped'`. A throwaway instance is asked, so the
 * probe never touches the plugin.
 */
const parentScope = (): 'scoped' => {
  try {
    new Elysia().as('scoped')
    return 'scoped'
  } catch {
    // Typed as 1.x's name: the package builds against the 1.4 types.
    return 'plugin' as 'scoped'
  }
}
const PARENT_SCOPE = parentScope()

/**
 * Next to a cookie of a `Response`, Elysia 2 sends each other cookie of
 * `set.headers` once. 1.4 sends only a string under the lower-case name.
 */
const SENDS_EVERY_COOKIE = PARENT_SCOPE !== 'scoped'

/**
 * The response headers an enricher gets to read, under lower-case names and
 * merged the way Elysia builds the wire response: a header on a returned
 * `Response` wins, and `set.headers` fills in the ones it lacks. `set-cookie`
 * is the exception: Elysia sends the cookies from both, so an enricher sees
 * every one (a string for a single cookie, an array for several). Only built
 * when an enricher will actually read it.
 */
const readableResponseHeaders = (
  setHeaders: object,
  responseHeaders?: Headers
): Record<string, unknown> => {
  const merged: Record<string, unknown> = Object.fromEntries(
    responseHeaders ?? []
  )
  const cookies = responseHeaders?.getSetCookie() ?? []
  const hasOwnCookies = cookies.length > 0
  try {
    // The request id can be a property that is not enumerable.
    const fields: Iterable<[string, unknown]> =
      setHeaders instanceof Headers
        ? setHeaders
        : Object.getOwnPropertyNames(setHeaders).map(name => [
            name,
            Reflect.get(setHeaders, name)
          ])
    for (const [name, value] of fields) {
      const key = name.toLowerCase()
      if (key === 'set-cookie') {
        const written = [value].flat().map(String)
        if (!hasOwnCookies) {
          cookies.push(...written)
        } else if (SENDS_EVERY_COOKIE) {
          cookies.push(...written.filter(cookie => !cookies.includes(cookie)))
        } else if (name === key && typeof value === 'string') {
          cookies.push(value)
        }
      } else if (!responseHeaders?.has(key)) {
        // Elysia sends two spellings of a name joined, and next to a `Response`
        // only the last.
        merged[key] =
          !responseHeaders && Object.hasOwn(merged, key)
            ? `${merged[key]}, ${value}`
            : value
      }
    }
  } catch {
    // A value has no text, so Elysia cannot send it either.
  }
  if (cookies.length > 0) {
    merged['set-cookie'] = cookies.length === 1 ? cookies[0] : cookies
  }
  return merged
}

/**
 * @template TFields - Field bag for the request-scoped `log`. Supply your own
 * interface to have TypeScript reject misspelled context keys; the default
 * allows any key, so untyped usage is unchanged.
 */
const createLogixlysiaPlugin = <TFields extends object = LogFields>(
  rawOptions: Options = {}
): LogixlysiaPlugin<TFields> => {
  const options = resolveOptions(rawOptions)
  const instance = `instance ${(instanceCount += 1)}`
  /** Each `Response` that this instance gave the id of a request. */
  const stamped = new WeakSet<object>()
  const findWaitUntil = (): WaitUntil | undefined =>
    options.config?.waitUntil ?? platformWaitUntil()
  const recordIn = (shared: SharedRequest): RequestRecord => {
    const existing = shared.records[instance] as RequestRecord | undefined
    if (existing) {
      return existing
    }
    // With every field here from the start, V8 never has to grow the record.
    const record: RequestRecord = {
      error: undefined,
      finalFlush: 'due',
      finish: finishRequest,
      handOff: handOffEarly,
      hasOwnLines: false,
      instance,
      isAnswered: false,
      isSampled: false,
      lateFlushQueued: false,
      log: undefined,
      phase: 'open',
      requestId: undefined,
      provisionalError: undefined,
      scopeOpen: false,
      seenByWrap: false,
      setHeaders: undefined,
      shared,
      streamPulled: false,
      // Late lines and abort listeners may run in a different invocation.
      waitUntil: findWaitUntil()
    }
    shared.records[instance] = record
    return record
  }
  const currentRecord = (request: Request): RequestRecord =>
    recordIn(currentRequest(request, instance))
  const contextStore = createRequestContextStore(key =>
    key instanceof Request ? currentRecord(key) : keyOf(key)
  )
  const recordOf = (
    request: Request,
    set: ResponseSet,
    store: { [INSTANCES]?: object }
  ): RequestRecord =>
    recordIn(
      findRequest(request, set) ?? openRequest(request, set, store[INSTANCES])
    )
  const sinks = resolveSinks(options.config)
  const baseLogger = createPluginLogger(options, contextStore, sinks)
  const wrapWs = createWsHandlerWrapper(
    options,
    baseLogger,
    contextStore,
    sinks.pathFilter
  )
  const requestIdConfig = resolveRequestIdConfig(
    options.config?.requestId,
    options.config?.onError
  )
  // Elysia 1.x resolves to nothing when a `beforeHandle` returns `null`. Bun
  // sends a 204 for that, and in development mode a page with a 200.
  let missingStatus = DEFAULT_STATUS
  let startedServer: StartedServer | null = null
  const enrichers = resolveEnrichers(options.config?.enrichers)
  const onSinkError = options.config?.onError
  const reportWaitUntilFailure = (error: unknown): void =>
    reportWaitUntilError(error, onSinkError)
  const flushTimeoutMs =
    options.config?.flushTimeoutMs ?? DEFAULT_FLUSH_TIMEOUT_MS
  const flushWithinDeadline = async (): Promise<void> => {
    const deadline = startDeadline(flushTimeoutMs)
    await flushAll(options, deadline.signal)
    deadline.dispose()
  }
  const handOver = (waitUntil: WaitUntil, work: () => Promise<void>): void => {
    try {
      const answer: unknown = waitUntil(work())
      catchRejection(answer, reportWaitUntilFailure)
    } catch (error) {
      reportWaitUntilFailure(error)
    }
  }
  /** With `line`, the flush waits until that line is written. */
  const handOffFlush = (
    record: RequestRecord,
    line?: Promise<void>,
    generation = 0
  ): void => {
    const waitUntil = record.waitUntil ?? findWaitUntil()
    if (!waitUntil) {
      return
    }
    const flush = { generation, running: true }
    handOver(waitUntil, () =>
      handOffFlushes.run(flush, async () => {
        if (line) {
          await line
        }
        await flushWithinDeadline()
        flush.running = false
      })
    )
  }
  /**
   * For a final line that can come after the answer. A platform may freeze the
   * function by then, unless `waitUntil` knew of the line before.
   */
  const handOffEarly = (record: RequestRecord, line: Promise<void>): void => {
    if (record.finalFlush === 'due') {
      handOffFlush(record, line)
      record.finalFlush = 'waiting'
    }
  }
  const handOffFinalFlush = (record: RequestRecord, isNeeded = true): void => {
    if (isNeeded && record.finalFlush === 'due') {
      handOffFlush(record)
    }
    record.finalFlush = 'started'
  }
  /**
   * A line written after the request's final one, from a body still being
   * sent, misses that line's flush. Lines written in the same tick share one.
   * A line a transport writes while a handed-off flush runs gets none, and
   * one written later by something that flush started gets one more flush
   * at most, or a transport that logs from its flush, at once or from a
   * timer, would be flushed without end.
   */
  const handOffLateFlush = (record: RequestRecord): void => {
    const parent = handOffFlushes.getStore()
    const generation = (parent?.generation ?? -1) + 1
    if (
      record.finalFlush !== 'started' ||
      record.lateFlushQueued ||
      parent?.running ||
      generation > LAST_LATE_FLUSH_GENERATION
    ) {
      return
    }
    record.lateFlushQueued = true
    queueMicrotask(() => {
      record.lateFlushQueued = false
      handOffFlush(record, undefined, generation)
    })
  }
  const logFilter = options.config?.logFilter
  const hidesAccessLinePath = resolveAccessLineFilter(logFilter?.accessLine)
  const hidesAccessLine = (
    request: Request,
    record: RequestRecord,
    status: number
  ): boolean =>
    status < CLIENT_ERROR_STATUS &&
    (record.shared.isDiscarded ||
      hidesAccessLinePath?.(parseRequestUrlOnce(request).pathname) === true)
  const emitCustomLog = (
    level: LogLevel,
    request: Request,
    message: string,
    context?: Record<string, unknown>,
    error?: Record<string, unknown>,
    dispatch?: RequestRecord
  ): void => {
    if (isSuppressed(sinks, level, logFilter, request)) {
      return
    }

    const record = dispatch ?? currentRecord(request)
    const { shared } = record
    if (!record.scopeOpen) {
      if (shared.set) {
        // Elysia 2 has the logger of the last instance in the store.
        openRequestScope(request, record, shared.set, true)
      } else if (shared.wrapper === undefined) {
        bufferBeforeRoll(request, record)
      } else {
        rollRequest(request, record)
      }
    }
    const timing = { beforeTime: shared.startedAt, dispatch: record }
    const outcome = baseLogger.log(
      level,
      request,
      error === undefined ? { context, message } : { context, error, message },
      timing
    )
    record.hasOwnLines = true
    if (outcome === 'written') {
      handOffLateFlush(record)
    }
  }

  const logAt =
    (level: LogLevel) =>
    (
      request: Request,
      message: string,
      context?: Record<string, unknown>
    ): void =>
      emitCustomLog(level, request, message, context)

  const logger = {
    ...baseLogger,
    debug: logAt('DEBUG'),
    error: logAt('ERROR'),
    info: logAt('INFO'),
    warn: logAt('WARNING')
  }

  // Elysia 2 deep-merges a later instance's state into an earlier one's
  // object of the same key, which would swap this logger's methods for the
  // later instance's. A tagged object is stored by reference instead.
  Object.defineProperty(logger, Symbol.toStringTag, { value: 'Logixlysia' })

  const createRequestLogger = (
    request: Request,
    record: RequestRecord
  ): RequestScopedLogger => {
    const log: RequestScopedLogger = {
      debug: (message, context) =>
        emitCustomLog('DEBUG', request, message, context, undefined, record),
      discard: () => {
        record.shared.isDiscarded = true
      },
      error: (error, context) => {
        if (typeof error === 'string') {
          emitCustomLog('ERROR', request, error, context, undefined, record)
          return
        }
        if (isSuppressed(sinks, 'ERROR', logFilter, request)) {
          return
        }
        const normalized = normalizeLoggedError(
          error,
          options.config?.logErrorPayload === true,
          options.config?.autoRedact === true
        )
        emitCustomLog(
          'ERROR',
          request,
          normalized.message,
          context,
          normalized.error,
          record
        )
      },
      fork: (label, fn) => forkJob(request, record, label, fn),
      info: (message, context) =>
        emitCustomLog('INFO', request, message, context, undefined, record),
      mergeContext: partial => contextStore.mergeContext(record, partial),
      warn: (message, context) =>
        emitCustomLog('WARNING', request, message, context, undefined, record)
    }
    Object.defineProperty(log, LINE_SETTLED, {
      value: (): boolean => record.phase === 'closed'
    })
    return log
  }
  const getRequestScopedLogger = (
    request: Request,
    record = currentRecord(request)
  ): RequestScopedLogger => {
    record.log ??= createRequestLogger(request, record)
    return record.log
  }
  Object.defineProperty(logger, REQUEST_LOGGER, {
    value: getRequestScopedLogger
  })

  const rollRequest = (request: Request, record: RequestRecord): void => {
    if (!record.isSampled) {
      logger.beginRequest(request, record)
      record.isSampled = true
    }
  }

  const bufferBeforeRoll = (request: Request, record: RequestRecord): void => {
    if (!record.isSampled) {
      logger.beginRequest(request, record, 'before-begin')
    }
  }

  /**
   * Opened once per request: from `onRequest`, from `runJob`, or, for a later
   * instance whose `onRequest` Elysia drops, from its derive. A line can come
   * without any of them, or before. `isForLine` then opens it with the id that
   * another instance has chosen, if any, and gives the client none.
   */
  const openRequestScope = (
    request: Request,
    record: RequestRecord,
    set: ResponseSet,
    isForLine = false
  ): void => {
    const isFirst = !record.scopeOpen
    if (!isFirst && (record.requestId || !requestIdConfig)) {
      return
    }
    if (isFirst) {
      record.scopeOpen = true
      if (!record.seenByWrap && record.shared.set) {
        flushedAfterHooks.add(options)
        // From JavaScript this can be `false`, which keeps every default.
        if (isObject(rawOptions)) {
          flushedAfterHooks.add(rawOptions)
        }
      }
      rollRequest(request, record)
    }
    const choice =
      requestIdConfig &&
      (isForLine
        ? findRequestId(record.shared, requestIdConfig)
        : chooseRequestId(request, record.shared, requestIdConfig))
    if (choice) {
      // The answer to an upgrade gets its headers from `set` alone. Outside Bun
      // Elysia 1.x adds a length to the one for a HEAD request, which fails and
      // ends the process when it did not build that answer itself.
      choice.isStamped ||=
        record.seenByWrap &&
        !request.headers.has('upgrade') &&
        (process.versions.bun !== undefined || request.method !== 'HEAD')
      record.requestId = choice
      contextStore.pinContext(record, { requestId: choice.id })
      if (!isForLine) {
        // Set at the start: a short-circuited request never reaches the later
        // hooks, and the wrap runs after the Response exists.
        addRequestIdHeader(record.shared, set, choice)
      }
    }
    record.setHeaders = set.headers

    if (isFirst && enrichers && !isExcludedRequest(sinks, request)) {
      applyRequestEnrichers(
        enrichers,
        contextStore,
        request,
        onSinkError,
        record
      )
    }
  }

  const openLogger = (
    request: Request,
    record: RequestRecord,
    set: ResponseSet
  ): RequestScopedLogger => {
    openRequestScope(request, record, set)
    record.shared.handlerRecord = record
    return getRequestScopedLogger(request, record)
  }

  const routeLogger = (
    request: Request,
    record: RequestRecord,
    set: ResponseSet,
    route: unknown,
    { context }: Pick<SharedRequest, 'context'>
  ): RequestScopedLogger => {
    rememberRoute(record, route)
    keepContext(record, { context }, UNSEEN)
    return openLogger(request, record, set)
  }

  /**
   * Everything the exits share once the status is known: run the response-phase
   * enrichers and resolve tail sampling, both before the request's final log
   * line, so it and any replayed records see the same context. Returns the
   * timing store for that final line.
   */
  const closeRequest = (
    request: Request,
    record: RequestRecord,
    status: number,
    responseHeaders?: Headers,
    error?: unknown
  ): StoreData => {
    const store = { beforeTime: record.shared.startedAt, dispatch: record }

    if (
      enrichers &&
      enrichers.response.length > 0 &&
      !isExcludedRequest(sinks, request)
    ) {
      const { answer, set } = record.shared
      // A wrap sees the final response, `set.headers` merged into it.
      const isFinal = record.seenByWrap || answer !== undefined
      applyResponseEnrichers(
        enrichers,
        contextStore,
        {
          durationMs: elapsedMs(store.beforeTime),
          headers: readableResponseHeaders(
            isFinal && responseHeaders
              ? {}
              : (set?.headers ?? record.setHeaders ?? {}),
            responseHeaders
          ),
          request,
          status
        },
        onSinkError,
        record
      )
    }

    logger.finalizeRequest(request, store, status, error)
    return store
  }

  const useAsyncLocalStorage = options.config?.useAsyncLocalStorage === true
  recordStorageMode(useAsyncLocalStorage)
  const scope = PARENT_SCOPE
  /**
   * What a request failed with, boxed, as its last hook can tell. An app can
   * have an `error` of its own in there. Elysia 1.x puts a `code` next to a
   * failure, and Elysia 2 runs a hook of ours before every other answer.
   */
  const failureIn = (
    { contextError }: SharedRequest,
    { context }: { context: { error?: unknown; status?: unknown } }
  ): { error: unknown } | undefined => {
    const { error, status } = context
    const hasFailed =
      scope === 'scoped'
        ? 'code' in context && error !== status
        : Object.hasOwn(context, 'error') && error !== contextError
    return hasFailed ? { error } : undefined
  }

  /** For a route behind a setup plugin, which our error hook does not reach. */
  const keepFailure = (request: Request, record: RequestRecord): void => {
    const { shared } = record
    const { context, routeRecord } = shared
    const failure =
      context && !routeRecord ? failureIn(shared, { context }) : undefined
    if (failure && !isLoggedFailure(request, failure.error)) {
      keepError(record, failure.error)
    }
  }

  const exitRequestScope = ({ shared }: RequestRecord): void => {
    if (useAsyncLocalStorage) {
      loggerStorage.enterWith(shared.callerLogger?.deref() ?? noopRequestLogger)
    }
  }

  /**
   * The final line for a request whose response Elysia has produced. Runs
   * once, with the status the client got. A request whose body is still
   * streaming is finished by the stream wrapper instead. A thrown value that
   * is neither a `Response` nor Elysia's own status() result is an error
   * whatever the status the client got (a later onError may have mapped it to
   * a 3xx, or a streamed body may have failed after a 200 went out); a thrown
   * status() result is an error only when its code says so, and a thrown
   * `Response` is logged like a returned one, its body left unread.
   *
   * The record lets go of the thrown value here, and of the returned one in
   * the wrap. The logger scope reaches the record, and a `Response` body
   * created inside that scope holds the scope, a cycle Bun 1.3 never collects.
   */
  const finishRequest = (
    request: Request,
    record: RequestRecord,
    givenStatus: number,
    responseHeaders?: Headers
  ): void => {
    if (record.phase === 'closed') {
      return
    }
    const { shared } = record
    // Elysia runs the last hook of another instance even after an error.
    if (isContested(record) && shared.owner !== instance) {
      const headers = keptHeaders(responseHeaders)
      shared.answer = { headers, status: givenStatus }
      if (!shared.owner) {
        // Elysia skipped the hooks from which another instance takes the
        // line, all but the last, and Elysia 2 that one too for a WebSocket.
        const owner = ownerOf(record)
        const finishAfterHooks = async (): Promise<void> => {
          await afterResponseHooks()
          claimLine(owner)
          owner.finish(request, owner, givenStatus, headers)
          finishRequest(request, record, givenStatus, headers)
        }
        handOffLines(owner, holdFlushes(finishAfterHooks()))
        return
      }
    }
    claimLine(record)
    const status = shared.isUpgraded ? SWITCHING_PROTOCOLS_STATUS : givenStatus
    record.phase = 'closed'
    settleReturnedError(record, status)
    shared.isOver = true
    if (shared.owner === instance) {
      if (shared.set) {
        // Only the last hook of this instance may have run, or none.
        openRequestScope(request, record, shared.set, true)
      }
      finishOthers(request, record, status)
    }
    const { error: thrown } = record
    record.error = undefined
    const answered = threwAnswer(thrown)
    const error = answered ? undefined : thrown
    if (shared.owner !== instance) {
      try {
        logger.finalizeRequest(
          request,
          { beforeTime: shared.startedAt, dispatch: record },
          status,
          error
        )
      } catch (failure) {
        reportFormatError(failure, onSinkError)
      }
      handOffFinalFlush(record, record.hasOwnLines)
      return
    }
    try {
      const store = closeRequest(
        request,
        record,
        status,
        responseHeaders,
        error
      )
      if (!isExcludedRequest(sinks, request)) {
        // A thrown status() still takes its message from its body; a thrown
        // Response is logged like a returned one, its body left unread.
        const thrownLine = answered
          ? Math.max(status, asStatusResponse(thrown)?.code ?? 0) >= 400 &&
            !(thrown instanceof Response)
          : thrown !== undefined
        if (thrownLine) {
          logger.handleHttpError(request, thrown, { ...store, status })
        } else if (!hidesAccessLine(request, record, status)) {
          logger.log(levelForStatus(status), request, { status }, store)
        }
      }
    } catch (failure) {
      reportFormatError(failure, onSinkError)
    }
    handOffFinalFlush(record)
  }

  /** Keeps what the line of a body that still streams needs of its response. */
  const keepAnswer = (record: RequestRecord, response: unknown): void => {
    record.streamStatus = responseStatus(response, missingStatus)
    if (enrichers?.response.length && response instanceof Response) {
      record.streamHeaders = keptHeaders(response.headers)
    }
  }

  /**
   * Called from a stream wrapper's `finally`. A body the wrap already saw the
   * response for is finished here with that status. A body that ended,
   * failed or handed Elysia a whole response before the response existed
   * goes back to `open`, so the wrap writes the line with the real status.
   */
  const settleStream = (request: Request, record: RequestRecord): void => {
    if (record.phase !== 'streaming') {
      return
    }
    if (record.streamStatus === undefined) {
      record.phase = 'open'
      return
    }
    finishRequest(request, record, record.streamStatus, record.streamHeaders)
  }

  /**
   * Follows a body through methods of its own. A wrapper would have to be
   * returned from the hook, and Elysia 2 then skips the app's later hooks.
   */
  const followBody = (
    request: Request,
    record: RequestRecord,
    body: object
  ): void => {
    record.phase = 'streaming'
    const finish = finishOnAbort(request, () => settleStream(request, record))
    const log = useAsyncLocalStorage
      ? getRequestScopedLogger(request, record)
      : undefined
    let isFirst = true
    watchIterator(body, {
      onEnd: failure => {
        if (failure) {
          record.error ??= streamFailure(failure.error)
        }
        finish()
      },
      onValue: value => {
        // Elysia uses a `ReadableStream` yielded first as the whole body and
        // never pulls the generator again. A `Response` yielded anywhere, or a
        // stream yielded later, is encoded like any other chunk.
        if (isFirst && value instanceof ReadableStream) {
          record.phase = 'open'
        }
        isFirst = false
      },
      // Elysia pulls every value after the first from a ReadableStream `pull`,
      // which Bun 1.3.14 runs in the context of whoever reads the body.
      run: call => {
        record.streamPulled = true
        return log ? loggerStorage.run(log, call) : call()
      }
    })
  }

  /** The same for an iterator of the app, which keeps its own methods. */
  const followOwn = (
    request: Request,
    record: RequestRecord,
    body: BodyIterator
  ): object => {
    const own = ownIterator(body)
    followBody(request, record, own)
    return own
  }

  /**
   * Keeps the body of a generator in its request's logger scope, which the
   * hooks leave when they write the line. They cannot return a wrapper for
   * it: with `aot: false` Elysia then skips the app's later hooks. An iterator
   * can answer several requests, so its methods are replaced only once.
   */
  const scopeBody = (
    request: Request,
    record: RequestRecord,
    handled: unknown
  ): void => {
    const body = unwrapStatus(handled)
    if (!useAsyncLocalStorage || !isIterator(body)) {
      return
    }
    const log = getRequestScopedLogger(request, record)
    if (!bodyLoggers.has(body)) {
      replaceMethods(
        body,
        call =>
          (...args) =>
            loggerStorage.run(bodyLoggers.get(body) ?? log, () => call(...args))
      )
    }
    bodyLoggers.set(body, log)
  }

  /**
   * Closes a request the wrap did not see: Elysia skips higher-order
   * functions with `aot: false`, and `group()` and `guard()` do not merge
   * them into the parent. The hooks then write the line.
   */
  const finishUnwrapped = (
    request: Request,
    record: RequestRecord,
    status: number,
    responseHeaders?: Headers
  ): void => {
    const { answer } = record.shared
    record.finish(
      request,
      record,
      answer?.status ?? status,
      answer ? answer.headers : responseHeaders
    )
    exitRequestScope(record)
  }

  /**
   * Elysia decides from a handler's source whether to await it, so one that
   * returns a promise from a branch reaches the hooks still running. The
   * server awaits it and answers a rejection with a 500 no hook sees. When a
   * `mapResponse` answers in its place, `onAfterResponse` writes the line.
   */
  const finishWhenSettled = async (
    request: Request,
    record: RequestRecord,
    set: ResponseSet,
    pending: Promise<unknown>
  ): Promise<void> => {
    record.pendingHandler = pending
    const hooksRan = holdFlushes(afterResponseHooks())
    claimLine(record)
    exitRequestScope(record)
    let status = SERVER_ERROR_STATUS
    let headers: Headers | undefined
    let failure: unknown
    try {
      const handled = await pending
      scopeBody(request, record, handled)
      keepReturnedError(record, handled)
      if (record.provisionalError) {
        followToResponse(record.provisionalError)
        // Elysia makes the answer of it once this has let go.
        await hooksRan
      }
      status = resolveHandledStatus(set.status, handled)
      headers = keptHeaders(headersToMap(handled, set.headers))
    } catch (error) {
      failure = error
    }
    await hooksRan
    if (record.phase === 'closed') {
      return
    }
    if (failure !== undefined) {
      record.error = failure
    }
    finishRequest(request, record, status, headers)
  }

  /**
   * Readies what a handler returned for the wrap, or closes a request that the
   * wrap did not see. Gives what Elysia is to send in its place, if anything.
   */
  const keepAnswered = (
    request: Request,
    record: RequestRecord,
    set: ResponseSet,
    handled: unknown,
    // Elysia lets a hook that calls something with its context have all of it,
    // a parsed body too. It goes by the text and does not see this.
    { context }: Pick<SharedRequest, 'context'>
  ): object | undefined => {
    const body = unwrapStatus(handled)
    record.isAnswered = true
    keepRequestIdHeader(record, set)
    keepContext(record, { context }, context?.error)
    try {
      readyAnswer(record, set, body)
      if (types.isPromise(body)) {
        readyLater(record, set, body)
      }
      keepReturnedError(record, handled)
      if (!record.seenByWrap) {
        finishReturned(request, record, set, handled)
        return
      }
      if (!isIterator(body)) {
        return
      }
      if (isOneTimeBody(body) && Object.isExtensible(body)) {
        followBody(request, record, body)
        return
      }
      // Not inside `status()`: Elysia sends some of these as JSON.
      return body === handled ? followOwn(request, record, body) : undefined
    } catch {
      // It threw as it was read. A later hook of the app can still answer in
      // its place.
      if (!record.seenByWrap) {
        finishReturned(request, record, set, undefined)
      }
    }
  }

  /** Closes a request the wrap did not see with what its handler returned. */
  const finishReturned = (
    request: Request,
    record: RequestRecord,
    set: ResponseSet,
    returned: unknown
  ): void => {
    scopeBody(request, record, returned)
    if (types.isPromise(returned)) {
      handOffEarly(record, finishWhenSettled(request, record, set, returned))
      return
    }
    if (record.provisionalError) {
      // A later hook can still answer in its place, so the last hook has the line.
      followToResponse(record.provisionalError)
      claimLine(record)
      exitRequestScope(record)
      closeUnwrappedLater(request, record, set)
      return
    }
    finishUnwrapped(
      request,
      record,
      resolveHandledStatus(set.status, returned),
      headersToMap(returned, set.headers)
    )
  }

  const closeUnwrappedLater = (
    request: Request,
    owner: RequestRecord,
    set: ResponseSet
  ): void => {
    const closeIfStillOpen = async (): Promise<void> => {
      await afterResponseHooks()
      if (owner.phase !== 'closed') {
        finishUnwrapped(request, owner, statusAfterError(owner, set))
      }
    }
    handOffLines(owner, holdFlushes(closeIfStillOpen()))
  }

  const logSocketFailure = (
    request: Request,
    record: RequestRecord,
    thrown: unknown
  ): void => {
    const store = { beforeTime: record.shared.startedAt, dispatch: record }
    try {
      const { error, message } = normalizeLoggedError(
        thrown,
        options.config?.logErrorPayload === true,
        options.config?.autoRedact === true
      )
      logger.log(
        levelForStatus(errorStatus(thrown)),
        syntheticRequest('WS', parseRequestUrlOnce(request).pathname),
        { error, message },
        store
      )
    } catch (failure) {
      reportFormatError(failure, onSinkError)
    }
  }

  const openJob = (name: string) => {
    const request = syntheticRequest('JOB', name)
    const record = currentRecord(request)
    try {
      openRequestScope(request, record, { headers: {} })
    } catch (failure) {
      reportFormatError(failure, onSinkError)
    }
    return { log: getRequestScopedLogger(request, record), record, request }
  }

  /** Runs `fn` in the scope of a job and writes the job's final line. */
  const runInJob = async <T>(
    { log, record, request }: ReturnType<typeof openJob>,
    fn: (log: RequestScopedLogger) => T | Promise<T>,
    successLine: boolean
  ): Promise<T> => {
    const finish = (status: number, error?: unknown): void => {
      record.phase = 'closed'
      try {
        const store = closeRequest(request, record, status, undefined, error)
        if (status >= CLIENT_ERROR_STATUS) {
          logger.handleHttpError(request, error, { ...store, status })
        } else if (successLine && !record.shared.isDiscarded) {
          logger.log(levelForStatus(status), request, { status }, store)
        }
      } catch (failure) {
        reportFormatError(failure, onSinkError)
      }
      handOffFinalFlush(record)
    }
    let value: T
    try {
      value = await loggerStorage.run(log, () => fn(log))
    } catch (error) {
      finish(SERVER_ERROR_STATUS, error)
      throw error
    }
    finish(DEFAULT_STATUS)
    return value
  }

  const runJob = async <T>(
    name: string,
    fn: (log: RequestScopedLogger<TFields>) => T | Promise<T>,
    jobOptions?: RunJobOptions
  ): Promise<T> => {
    if (typeof name !== 'string' || name.length === 0) {
      throw new TypeError(
        "logixlysia: runJob(name, fn) expects a non-empty job name first, e.g. plugin.runJob('nightly-sync', log => {})"
      )
    }
    const { successLine = true } = jobOptions ?? {}
    if (typeof successLine !== 'boolean') {
      throw new TypeError(
        "logixlysia: runJob options.successLine must be a boolean, e.g. plugin.runJob('nightly-sync', fn, { successLine: false })"
      )
    }
    return await runInJob(
      openJob(name),
      fn as (log: RequestScopedLogger) => T | Promise<T>,
      successLine
    )
  }

  const parentLink = (
    parent: Request,
    dispatch: RequestRecord
  ): Record<string, unknown> => {
    const { requestId } = contextStore.peekContext(dispatch)
    return typeof requestId === 'string'
      ? { parentRequestId: requestId }
      : {
          parentRequest: {
            method: parent.method,
            path: parseRequestUrlOnce(loggedRequest(sinks, parent)).pathname
          }
        }
  }

  const forkJob = (
    parent: Request,
    dispatch: RequestRecord,
    label: string,
    fn: (log: RequestScopedLogger) => unknown
  ): Promise<void> => {
    assertForkArguments(label, fn)
    const job = openJob(label)
    contextStore.pinContext(job.request, parentLink(parent, dispatch))
    const lifetime = settle(runInJob(job, fn, true))
    handOffEarly(job.record, lifetime)
    return lifetime
  }

  /**
   * Holds the line of a returned live stream until its body ends, so the
   * line has the real duration, an error the stream failed with, and what
   * was merged while it ran.
   */
  const finishWhenBodyEnds = (
    request: Request,
    record: RequestRecord,
    response: Response,
    source: ReadableStream<Uint8Array>
  ): Response => {
    const { headers, status, statusText } = response
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    try {
      reader = request.signal.aborted
        ? undefined
        : readerOf(source, request, startedServer)
    } catch (error) {
      // A file is opened here. When that fails nothing can read the stream any
      // more, so the request fails with it and the server answers 500.
      record.error ??=
        options.config?.autoRedact === true
          ? withoutPath(error as Error)
          : error
      finishRequest(request, record, SERVER_ERROR_STATUS)
      throw error
    }
    if (!reader) {
      finishRequest(request, record, status, headers)
      return response
    }
    const finish = finishOnAbort(request, thrown => {
      record.error ??= thrown
      finishRequest(request, record, status, headers)
    })
    const body = observeBody(reader, finish)
    const followed = new Response(body, { headers, status, statusText })
    if (stamped.has(response)) {
      stamped.add(followed)
    }
    return followed
  }

  const createWrap = (fetch: Fetch) => {
    const inner = fetch[VISIT] ?? ((request, server) => fetch(request, server))
    const visit: Visit = (request, server, shared) => {
      const record = recordIn(shared)
      record.seenByWrap = true
      shared.wrapper = instance
      const respond = async (): Promise<unknown> => {
        let answered: unknown
        let response: unknown
        try {
          response = await inner(request, server, shared)
          // The first hook can have given the record to another wrap's dispatch.
          answered = answeredWith(record.shared)
          if (types.isPromise(answered)) {
            answered = await peek(answered)
          }
          response = withRequestIdHeader(record, answered, response, stamped)
        } catch (error) {
          // Elysia rejects when mapping an error throws again (a cookie it
          // cannot serialize, say), and the server then answers 500.
          record.error ??= error
          finishRequest(request, record, SERVER_ERROR_STATUS)
          throw error
        }
        keepFailure(request, record)
        keepReturnedError(record, answered)
        record.shared.context = undefined
        // The runtime neither reads nor cancels the body of a HEAD response, so
        // waiting for its end would leave the request without a line. Bun 1.3
        // does the same once the client has left.
        const sendsBody = request.method !== 'HEAD'
        const isPulled = isBodyPulled(request, record)
        if (sendsBody && isPulled && isIterated(response)) {
          // The body is still being produced; the stream wrapper finishes it.
          keepAnswer(record, response)
          return response
        }
        // Elysia 2 hands an `sse()` body over before its first pull, and a
        // later hook can have put another body in the place of that one.
        if (sendsBody && response instanceof Response) {
          const live = liveStreamBody(
            response,
            isPulled || isUnseenStream(record, answered),
            answered
          )
          if (live) {
            return finishWhenBodyEnds(request, record, response, live)
          }
        }
        const sent =
          record.error === undefined
            ? fileAnswer(
                request,
                answered,
                response,
                options.config?.autoRedact === true
              )
            : undefined
        record.error ??= sent?.error
        finishRequest(
          request,
          record,
          sent?.status ?? responseStatus(response, missingStatus),
          response instanceof Response ? response.headers : undefined
        )
        return response
      }
      return useAsyncLocalStorage
        ? loggerStorage.run(getRequestScopedLogger(request, record), respond)
        : respond()
    }
    const wrapped: Fetch = (request, server) =>
      startRequest(request, server, visit)
    wrapped[VISIT] = visit
    return { fetch, wrapped }
  }
  let wrap: ReturnType<typeof createWrap> | undefined
  const wrapFetch = (fetch: Fetch): Fetch => {
    // Elysia 1.x wraps the same function again for every request.
    if (wrap?.fetch !== fetch) {
      wrap = createWrap(fetch)
    }
    return wrap.wrapped
  }

  // A scoped derive reaches one parent. This global one gives `log` to an app
  // that mounts the plugin through a setup plugin. It has its own name because
  // Elysia drops a later instance's hooks whose checksum matches a merged global
  // hook, which would remove the per-module derive below.
  const logPlugin = new Elysia({ name: 'Logixlysia/log' }).derive(context => {
    const { request, route, set, store } = context
    const record = recordOf(request, set, store)
    return { log: routeLogger(request, record, set, route, { context }) }
  })
  if (scope !== 'scoped') {
    // It would change what such an app answers on Elysia 1.x: in a route with an
    // `afterHandle` hook all `mapResponse` hooks run, not only up to the first
    // that answers. There the wrap goes by the `Response` alone.
    logPlugin.onAfterHandle(context => {
      const { request, response, responseValue, set, store } = context
      const record = recordOf(request, set, store)
      const handled = responseValue ?? response
      return record.seenByWrap && ownerOf(record) === record
        ? keepAnswered(request, record, set, handled, { context })
        : undefined
    })
  }

  const app = new Elysia({
    detail: {
      description:
        'Logixlysia is a plugin for Elysia that provides a logger and pino logger.',
      tags: ['logging', 'pino']
    },
    name: 'Logixlysia'
  }).wrap(wrapFetch)

  // @ts-expect-error — derived log typing matches LogixlysiaSingleton.
  const plugin = app
    .state('logger', logger)
    .state('pino', logger.pino)
    .state('beforeTime', 0n)
    .state(INSTANCES, { [instance]: true })
    .use(logPlugin.as('global'))
    .derive(({ request, set, store }) => {
      const record = recordOf(request, set, store)
      record.shared.routeRecord = record
      claimAmongWraps(record)
      return { log: openLogger(request, record, set) }
    })
    .onStart(({ server }): void => {
      startedServer = server
      trackUpgrades(server)
      if (server?.development === false) {
        missingStatus = NO_CONTENT_STATUS
      }
      startServer(server ?? undefined, options)
    })
    .onStop(async () => {
      await shutdownWithin(options, flushTimeoutMs, { close: false })
    })
    .onRequest(context => {
      const { request, set, store } = context
      const record = recordOf(request, set, store)
      const { shared } = record
      store.beforeTime = shared.startedAt
      shared.instances = store[INSTANCES]
      openRequestScope(request, record, set)
      if (record.seenByWrap) {
        return
      }

      shared.isDynamic = isDynamic({ context })
      if (useAsyncLocalStorage) {
        if (shared.callerLogger === undefined) {
          const caller = loggerStorage.getStore()
          shared.callerLogger = caller ? new WeakRef(caller) : null
        }
        loggerStorage.enterWith(getRequestScopedLogger(request, record))
        queueMicrotask(() => {
          // Until it has run a microtask, Bun before 1.4 keeps what a server
          // callback entered for whatever comes next: a timer or a request.
        })
      }
    })
    .onAfterHandle(context => {
      const { request, response, responseValue, set, store } = context
      const record = recordOf(request, set, store)
      // Elysia 2 fills only `responseValue`, and 1.x with `aot: false` only
      // `response`.
      const handled = responseValue ?? response
      // Elysia would wait for this hook if a call came right after `return`.
      return record.isAnswered
        ? undefined
        : keepAnswered(request, record, set, handled, { context })
    })
    .onError(({ code, error, request, route, set, store }) => {
      // The socket's hook wrote a line for it. The upgrade did not fail, and
      // can still be open here.
      if (isLoggedFailure(request, error)) {
        return
      }
      // A body that fails to parse ends the request before any derive runs.
      const record = recordOf(request, set, store)
      const { shared } = record
      if (shared.wrapper) {
        // A compiled app runs this for the routes of the instance alone.
        shared.routeRecord ??= record
      }
      const isKnown = isSeenAgain(record, error)
      rememberRoute(record, route)
      const owner = ownerOf(record)
      const isOver = owner.phase === 'closed'
      // Inside `group()` and `guard()` no hook of ours sees the upgrade. A
      // request that fails has a `code`, but not with `aot: false` or Elysia 2.
      const failsWithCode = scope === 'scoped' && !shared.isDynamic
      const isOfSocket =
        shared.isUpgraded ||
        upgrading === request ||
        (isSocketRequest(request) &&
          code === undefined &&
          (isOver || failsWithCode))
      if (isOfSocket && !isOver) {
        logSocketFailure(request, record, error)
        return
      }
      keepError(record, error)
      keepRequestIdHeader(record, set)
      if (isOver) {
        openRequestScope(request, record, set, true)
        if (isOfSocket) {
          logSocketFailure(request, record, error)
        } else if (!isKnown) {
          // Thrown after the line was written (a route afterHandle, a response
          // schema): a second, error line.
          const line = { beforeTime: shared.startedAt, dispatch: record }
          logger.handleHttpError(request, error, line)
        }
        if (!owner.seenByWrap) {
          exitRequestScope(record)
        }
      } else if (owner.seenByWrap) {
        claimLine(owner)
      } else {
        // An instance whose wrap saw the request finishes it before the close
        // below runs, and must find the line taken. The line is taken here
        // and not earlier, in the derive: an error hook registered before
        // this instance can throw, and then no hook of this instance runs
        // again to write the line it took.
        claimLine(owner)
        // Compiled Elysia 1.x skips a scoped afterResponse after an error, so
        // the close onAfterResponse would do is also scheduled here.
        closeUnwrappedLater(request, owner, set)
      }
    })
    .onAfterResponse(context => {
      const { request, response, responseValue, set, store } = context
      const instances = store[INSTANCES]
      const known = findRequest(request, set)
      if (!known && isWrapOnly(request, instances)) {
        return
      }
      const shared = known ?? openRequest(request, set, instances)
      const failure = failureIn(shared, { context })
      const own = recordIn(shared)
      if (!(failure && shared.wrapper)) {
        // After an error a compiled app runs those of the app for any route.
        shared.routeRecord ??= own
      }
      const record = ownerOf(own)
      if (record.seenByWrap || record.phase === 'closed') {
        claimAmongWraps(record)
        return
      }
      if (
        record.pendingHandler !== undefined &&
        record.pendingHandler === (responseValue ?? response)
      ) {
        return
      }
      // An exit that reached neither hook above (a resolve short-circuit, or an
      // error an earlier app-wide onError answered).
      if (failure) {
        record.error = failure.error
        isSeenAgain(record, failure.error)
      }
      const { headers, status } = answerSeen(
        record,
        set,
        response,
        responseValue
      )
      finishUnwrapped(request, record, status, headers)
    })
    .as(scope) as Logixlysia<TFields>

  // Elysia 2 keeps state off the instance, and `plugin.store.pino` is how an
  // app reaches pino outside a handler.
  if (!('store' in (plugin as object))) {
    const store: LogixlysiaStore = { beforeTime: 0n, logger, pino: logger.pino }
    Object.assign(plugin, { store })
  }

  return Object.assign(plugin, { runJob, wrapWs }) as LogixlysiaPlugin<TFields>
}

const flushAndClose = async (
  options: Options,
  close: boolean
): Promise<void> => {
  await flushAll(options)
  if (close) {
    await Promise.allSettled([closeTransports(options), closeAllFileSinks()])
  }
}

/**
 * Drains every transport and file sink; with `close: true` also releases
 * them. For processes that stop without Elysia's `onStop` (workers,
 * scripts, custom signal handlers). Safe to call more than once.
 *
 * Without `timeoutMs` it waits as long as delivery takes. With it, it waits
 * at most that long for the flush and the close together: transports get
 * `{ signal }`, which aborts at the deadline, and a deadline that passes is
 * reported once through `config.onError` with `sink: 'shutdown'`. `0`
 * starts the work and does not wait. The promise never rejects; a
 * `timeoutMs` outside 0 to 2147483647 throws.
 */
export const flushLogixlysia = (
  options: Options,
  { close = false, timeoutMs }: { close?: boolean; timeoutMs?: number } = {}
): Promise<void> => {
  if (timeoutMs === undefined) {
    return flushAndClose(options, close)
  }
  validateTimeoutMs('timeoutMs', timeoutMs)
  return shutdownWithin(options, timeoutMs, { close })
}

export { resolveOptions } from './config/resolve-options'
export { useLogger } from './context/storage'
export type {
  CatalogError,
  ErrorCatalog,
  ErrorCatalogLink,
  ErrorDefinition,
  ErrorFactory,
  ErrorFactoryInit,
  ErrorListEntry,
  HttpErrorInit,
  HttpErrorPayload
} from './errors'
export {
  defineErrors,
  HttpError,
  isHttpErrorPayload,
  listErrors
} from './errors'
export type {
  DeepPartial,
  Enricher,
  EnricherFields,
  EnricherLike,
  EnricherResponseInput,
  FormattingConfig,
  HeadSamplingConfig,
  LogDetails,
  LogFields,
  LogFilter,
  Logger,
  LogixlysiaConfig,
  LogixlysiaContext,
  LogixlysiaStore,
  LogLevel,
  LogPreset,
  LogRotationConfig,
  Options,
  OutputConfig,
  Pino,
  PinoConfig,
  PrettyPrintConfig,
  RedactionConfig,
  RequestIdConfig,
  RequestScopedLogger,
  RequestTrackingConfig,
  SamplingConfig,
  SinkErrorContext,
  StoreData,
  TailSamplingConfig,
  Transport
} from './interfaces'
export { createLogger, createPluginLogger } from './logger'
export type { ResolvedRequestIdConfig } from './middleware/request-id'
export {
  getOrCreateRequestId,
  resolveRequestIdConfig
} from './middleware/request-id'
export type {
  RequestOutcome,
  SamplingDecision,
  SamplingRuntime
} from './sampling'
export { resolveSampling } from './sampling'
export type { WebSocketLike } from './websocket/wrap-ws'
export type { WsHandlerHooks } from './websocket/wrap-ws'
export { createWsHandlerWrapper } from './websocket/wrap-ws'

export default createLogixlysiaPlugin
export const logixlysia: typeof createLogixlysiaPlugin = createLogixlysiaPlugin
