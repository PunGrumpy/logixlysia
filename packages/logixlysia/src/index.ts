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
import { sharedRequest, startRequest } from './context/shared-request'
import type { InstanceRecord } from './context/shared-request'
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
  withoutPath
} from './helpers/served-file'
import {
  getStatusCode,
  asStatusResponse,
  isStatusResponse,
  levelForStatus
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
import { isObject } from './utils/is-record'
import { replaceMethods, watchIterator } from './utils/iterator'
import { createErrorReporter, reportFormatError } from './utils/report'
import { parseRequestUrlOnce } from './utils/request-url'
import { settle } from './utils/settle'
import { syntheticRequest } from './utils/synthetic-request'
import { readKey } from './utils/unserializable'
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
const CLIENT_ERROR_STATUS = 400
const SERVER_ERROR_STATUS = 500
const reportWaitUntilError = createErrorReporter('shutdown', 'waitUntil failed')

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
  if (statusResponse) {
    return statusResponse.code
  }

  if (response instanceof Response && response.status !== DEFAULT_STATUS) {
    return response.status
  }

  return setStatus === undefined ? DEFAULT_STATUS : getStatusCode(setStatus)
}

/**
 * What `log.discard()` was called for: a dispatch, keyed like `lineOwners`
 * below so a Request forwarded to another app's `handle()` keeps its line
 * there, or the record itself for a job and for a call made before the
 * dispatch is known. Shared by every instance: the instance that writes the
 * line is not always the one whose `log` the handler held.
 */
const discarded = new WeakSet<object>()

/**
 * The instance that writes a dispatch's line, keyed like `chosenRequestIds`
 * below: a Request forwarded to another app's `handle()` gets a line there
 * and keeps its own here.
 */
const lineOwners = new WeakMap<object, string>()

/** The instance of each wrap. Elysia 2 can run several, one inside the other. */
const wrapOwners = new WeakMap<object, string>()

/**
 * The state in which each instance of an app leaves its name. Elysia merges the
 * state of every module into one, and its first `onRequest` hook can read it.
 */
const INSTANCES = '~logixlysia'

let instanceCount = 0

/**
 * What the client got, as the wrap of one instance saw it, for each dispatch
 * whose line another instance writes from its hooks. They do not see it all.
 */
const answersSeen = new WeakMap<object, { headers?: Headers; status: number }>()

/** Whether another instance on the app can write the line of a wrapped request. */
const isContested = ({ instances = {}, seenByWrap }: RequestRecord): boolean =>
  seenByWrap && Object.keys(instances).length > 1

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
      const upgraded: unknown = Reflect.apply(original, this, args)
      const [request] = args
      if (upgraded === true && request instanceof Request) {
        const shared = sharedRequest(request) ?? startRequest(request)
        shared.isUpgraded = true
      }
      return upgraded
    }
  )
}

interface ChosenRequestId {
  /** The header key, as the instance that chose the id spelled it. */
  header: string
  id: string
  /**
   * Whether `withRequestIdHeader` gives the response the id. In `set.headers`
   * the id is then hidden, so that an object without another header still
   * counts as empty for Elysia.
   */
  isStamped: boolean
  /**
   * The id of an earlier request that a headers object of the app shows. A
   * handler can assign a copy of that object.
   */
  leftover?: number | string
}

/**
 * Elysia makes one for every dispatch and hands it to each instance in it. An
 * app can assign one `headers` object from every request, so that object
 * stands for no dispatch.
 */
interface ResponseSet {
  headers: Record<string, string | number>
  status?: number | string
}

/**
 * One for each header name, by a dispatch's `set`. Not by the Request: a
 * handler can pass its Request to another app's `handle()`, a new dispatch
 * whose plugin chooses its own id.
 */
const chosenRequestIds = new WeakMap<ResponseSet, ChosenRequestId[]>()

/** The id another instance in this dispatch already chose for the header name. */
const findRequestId = (
  set: ResponseSet,
  config: ResolvedRequestIdConfig
): ChosenRequestId | undefined => {
  const name = config.header.toLowerCase()
  return chosenRequestIds
    .get(set)
    ?.find(({ header }) => header.toLowerCase() === name)
}

/** That one, else one this instance chooses now under its own header key. */
const chooseRequestId = (
  request: Request,
  set: ResponseSet,
  config: ResolvedRequestIdConfig
): ChosenRequestId => {
  const existing = findRequestId(set, config)
  if (existing) {
    return existing
  }
  const choice: ChosenRequestId = {
    header: config.header,
    id: getOrCreateRequestId(request, config),
    isStamped: false
  }
  chosenRequestIds.set(set, [...(chosenRequestIds.get(set) ?? []), choice])
  return choice
}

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
 * The dispatch whose request id a headers object shows. One that hides an id
 * has no entry: no app hides its own, so the id is that of a request.
 */
const idHolders = new WeakMap<ResponseSet['headers'], ResponseSet>()

/**
 * Puts the request id on `set.headers` as the request starts. In place, because
 * a hook may have kept the object to add a header later. On a copy when it is
 * a `Headers`, or an object that holds the id of another request because the
 * app shares it. The copy of a frozen object is frozen, so that a later write
 * to it fails as it does without the plugin.
 */
const addRequestIdHeader = (
  set: ResponseSet,
  choice: ChosenRequestId
): void => {
  const { headers } = set
  const { header, id, isStamped } = choice
  const written = headers?.[header]
  if (written === id) {
    return
  }
  const names = Object.keys(headers ?? {})
  const isShown = !isStamped || names.length > 0
  const isLeftover = (idHolders.get(headers) ?? set) !== set
  if (isLeftover) {
    choice.leftover = written
  }
  if (
    headers &&
    (written === undefined || (names.includes(header) && !isLeftover)) &&
    !(headers instanceof Headers) &&
    Reflect.defineProperty(headers, header, {
      configurable: true,
      enumerable: isShown,
      value: id,
      writable: true
    })
  ) {
    if (isShown) {
      idHolders.set(headers, set)
    }
    return
  }
  const copy = withRequestId(headers, choice, id)
  Reflect.set(
    set,
    'headers',
    Object.isFrozen(headers) ? Object.freeze(copy) : copy
  )
}

/** What Elysia makes a `Response` of, for one request alone. */
const PLAIN_ANSWERS = new Set<unknown>([Array, Object])

/**
 * Whether Elysia made `response` from the plain value or the stream a handler
 * returned. A later hook can answer with a `Response` of its own. One without a
 * body hardly ever has the status of `set`, nor the type that Elysia gives.
 */
const isMadeAnew = (
  { set, shared: { returned } }: RequestRecord,
  response: Response
): boolean =>
  (returned instanceof ReadableStream ||
    isIterator(returned) ||
    ((typeof returned === 'string' ||
      (isObject(returned) &&
        PLAIN_ANSWERS.has(readKey(returned, 'constructor')))) &&
      response.headers.has('content-type'))) &&
  response.status === resolveHandledStatus(set?.status)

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
  response: unknown,
  stamped: WeakSet<object>
): unknown => {
  const { requestId, setHeaders, shared } = record
  const id = requestId && setHeaders?.[requestId.header]
  if (!requestId || id === undefined || !(response instanceof Response)) {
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
    if (!stamped.has(shared.returned as object)) {
      if (response.headers.has(header)) {
        // Elysia wrote it there, when `set.headers` shows it.
        if (response.headers.get(header) === `${id}`) {
          stamped.add(response)
        }
        return response
      }
      if (!isMadeAnew(record, response) && bodyOf(response) === 'none') {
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
  const answer = asStatusResponse(returned)?.response ?? returned
  if (
    process.versions.bun &&
    answer instanceof Response &&
    (headers instanceof Headers || Object.keys(headers ?? {}).length > 0) &&
    givenHeaders(answer).has('transfer-encoding')
  ) {
    answer.headers.delete('transfer-encoding')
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
  }
  if (shared.wraps > 0) {
    shared.returned = returned
    shared.returnedStored = isStoredEvents(returned, set.headers)
  }
}

/** For a promise that Elysia hands on. It reads what that gave after this. */
const readyLater = async (
  record: RequestRecord,
  set: ResponseSet,
  pending: Promise<unknown>
): Promise<void> => {
  const { shared } = record
  try {
    const returned = await pending
    // A later hook can have answered before the promise settled.
    if (shared.wraps === 0 || shared.returned === pending) {
      readyAnswer(record, set, returned)
    }
  } catch {
    // Elysia answers for a handler that failed.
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
  error?: unknown
  /**
   * The flush that delivers the final line. `waiting` is with `waitUntil` and
   * starts once that line is written. `started` leaves out any later line,
   * which needs a flush of its own.
   */
  finalFlush: 'due' | 'waiting' | 'started'
  /** Finishes a request that waits for another instance to take its line. */
  finishLate?: () => void
  /** The app logged through this instance during the request. */
  hasOwnLines: boolean
  /** The state of the app under `INSTANCES`. An app can drop it. */
  instances?: object
  /** Elysia ran a hook that it runs for the routes of this instance alone. */
  isOwn: boolean
  lateFlushQueued: boolean
  log?: RequestScopedLogger
  /** The promise a handler returned unawaited; the line waits for it. */
  pendingHandler?: Promise<unknown>
  phase: 'open' | 'streaming' | 'closed'
  requestId?: ChosenRequestId
  scopeOpen: boolean
  seenByWrap: boolean
  set?: ResponseSet
  /** The `set.headers` the scope opened with, the request id in it. */
  setHeaders?: ResponseSet['headers']
  streamHeaders?: Headers
  streamPulled: boolean
  streamStatus?: number
  waitUntil?: WaitUntil
}

const rememberRoute = ({ shared }: RequestRecord, route: unknown): void => {
  if (typeof route === 'string' && route.length > 0) {
    shared.route = route
  }
}

/**
 * Whether what a request threw is an answer, a `Response` or a `status()`
 * result, which Elysia sends as the response and is not an error. Inspecting
 * a thrown value can itself throw (a getter on a hand-built object), and that
 * must never reach the request, so such a value counts as an error.
 */
const threwAnswer = (thrown: unknown): boolean => {
  try {
    return thrown instanceof Response || isStatusResponse(thrown)
  } catch {
    return false
  }
}

/** `undefined` in a record means nothing failed, yet a stream can fail with it. */
const streamFailure = (thrown: unknown): unknown =>
  thrown === undefined
    ? new Error('The response stream failed with undefined')
    : thrown

/** `missing` is the status the server sends when it gets no `Response`. */
const responseStatus = (response: unknown, missing: number): number =>
  response instanceof Response ? response.status : missing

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
  mayIterate: boolean
): ReadableStream<Uint8Array> | undefined => {
  const { headers } = response
  if (
    headers.has('content-encoding') ||
    !(mayIterate || isLive(headers)) ||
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
 * Whether a handler returned a `Response` over a file or bytes that goes out as
 * a stream of events. Elysia can build a new one from it, which has a stream.
 */
const isStoredEvents = (
  returned: unknown,
  setHeaders: ResponseSet['headers']
): boolean => {
  if (!(returned instanceof Response)) {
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
  if (!(returned instanceof Response)) {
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

/** Elysia streams whatever has a `next()`. */
const isIterator = (value: unknown): value is BodyIterator =>
  isObject(value) && typeof value.next === 'function'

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
    const written: Iterable<[string, unknown]> =
      setHeaders instanceof Headers
        ? setHeaders
        : Object.getOwnPropertyNames(setHeaders).map(name => [
            name,
            Reflect.get(setHeaders, name)
          ])
    for (const [name, value] of written) {
      const key = name.toLowerCase()
      if (key === 'set-cookie') {
        // Next to a cookie of the `Response`, Elysia 1.4 sends only a string,
        // and only under the lower-case name.
        if (!hasOwnCookies || (name === key && typeof value === 'string')) {
          cookies.push(...[value].flat().map(String))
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
  const previousBySet = new WeakMap<object, RequestRecord>()
  const instance = `instance ${(instanceCount += 1)}`
  /** Each `Response` that this instance gave the id of a request. */
  const stamped = new WeakSet<object>()
  const openRecord = (request: Request): RequestRecord => {
    const shared = sharedRequest(request) ?? startRequest(request)
    const existing = shared.records[instance] as RequestRecord | undefined
    if (existing) {
      return existing
    }
    // With every field here from the start, V8 never has to grow the record.
    const record: RequestRecord = {
      error: undefined,
      finalFlush: 'due',
      hasOwnLines: false,
      instances: undefined,
      isOwn: false,
      lateFlushQueued: false,
      log: undefined,
      phase: 'open',
      requestId: undefined,
      scopeOpen: false,
      seenByWrap: false,
      set: undefined,
      setHeaders: undefined,
      shared,
      streamPulled: false,
      waitUntil: undefined
    }
    shared.records[instance] = record
    return record
  }
  const findWaitUntil = (): WaitUntil | undefined =>
    options.config?.waitUntil ?? platformWaitUntil()
  const contextStore = createRequestContextStore(key =>
    key instanceof Request ? openRecord(key) : keyOf(key)
  )

  // Late hooks must still see the closed record. Only a new dispatch replaces it.
  const openDispatch = (request: Request, set?: ResponseSet): RequestRecord => {
    let record = openRecord(request)
    record.finishLate?.()
    // An instance whose sibling wrote the line can still have an open record.
    const isNext = set && record.set && record.set !== set
    if (record.phase === 'closed' || (isNext && record.phase !== 'streaming')) {
      // An unwrapped error may still be waiting for its afterResponse hook.
      if (record.set) {
        previousBySet.set(record.set, record)
      }
      const { shared } = record
      shared.records[instance] = undefined
      // A later instance finds the new dispatch started.
      if (sharedRequest(request) === shared) {
        startRequest(request, shared.records)
      }
      record = openRecord(request)
    }
    record.set ??= set
    // Late lines and abort listeners may run in a different invocation.
    record.waitUntil ??= findWaitUntil()
    return record
  }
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
  const isDiscarded = (record: RequestRecord): boolean =>
    discarded.has(record) ||
    (record.set !== undefined && discarded.has(record.set))
  const hidesAccessLine = (
    request: Request,
    record: RequestRecord,
    status: number
  ): boolean =>
    status < CLIENT_ERROR_STATUS &&
    (isDiscarded(record) ||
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

    const record = dispatch ?? openRecord(request)
    const timing = { beforeTime: record.shared.startedAt, dispatch: record }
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
        discarded.add(record.set ?? record)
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
  const getRequestScopedLogger = (request: Request): RequestScopedLogger => {
    const record = openRecord(request)
    record.log ??= createRequestLogger(request, record)
    return record.log
  }
  Object.defineProperty(logger, REQUEST_LOGGER, {
    value: getRequestScopedLogger
  })

  /**
   * Opened once per request: from `onRequest`, from `runJob`, or, for a later
   * instance whose `onRequest` Elysia drops, from its derive. A request that is
   * answered before that derive runs opens it for its line, too late to send
   * the client an id.
   */
  const openRequestScope = (
    request: Request,
    record: RequestRecord,
    set: ResponseSet,
    isAnswered = false
  ): void => {
    if (record.scopeOpen) {
      return
    }
    record.scopeOpen = true
    if (!record.seenByWrap && record.set) {
      flushedAfterHooks.add(options)
      // From JavaScript this can be `false`, which keeps every default.
      if (isObject(rawOptions)) {
        flushedAfterHooks.add(rawOptions)
      }
    }
    logger.beginRequest(request)
    const choice =
      requestIdConfig &&
      (isAnswered
        ? findRequestId(set, requestIdConfig)
        : chooseRequestId(request, set, requestIdConfig))
    if (choice) {
      // The answer to an upgrade gets its headers from `set` alone.
      choice.isStamped ||= record.seenByWrap && !request.headers.has('upgrade')
      record.requestId = choice
      contextStore.pinContext(request, { requestId: choice.id })
      if (!isAnswered) {
        // Set at the start: a short-circuited request never reaches the later
        // hooks, and the wrap runs after the Response exists.
        addRequestIdHeader(set, choice)
      }
    }
    record.setHeaders = set.headers

    if (enrichers && !isExcludedRequest(sinks, request)) {
      applyRequestEnrichers(enrichers, contextStore, request, onSinkError)
    }
  }

  const openLogger = (
    request: Request,
    set: ResponseSet
  ): RequestScopedLogger => {
    const record = openDispatch(request, set)
    openRequestScope(request, record, set)
    claimAmongWraps(record, set)
    return getRequestScopedLogger(request)
  }

  const routeLogger = (
    request: Request,
    set: ResponseSet,
    route: unknown
  ): RequestScopedLogger => {
    rememberRoute(openDispatch(request, set), route)
    return getRequestScopedLogger(request)
  }

  /**
   * Puts the request id on the headers object a handler assigned over the one
   * the id was written to, if the handler gave it none, and shows the id in one
   * that got another header. The id is the one in the old object, where the
   * handler can have changed or removed it.
   */
  const keepRequestIdHeader = (
    record: RequestRecord,
    set: ResponseSet
  ): void => {
    const { requestId, setHeaders } = record
    if (!requestId) {
      return
    }
    const { header } = requestId
    if (setHeaders !== set.headers) {
      const id =
        setHeaders instanceof Headers
          ? (setHeaders.get(header) ?? undefined)
          : setHeaders?.[header]
      const given = writtenHeader(set.headers, header.toLowerCase())
      const isGiven =
        (given ?? requestId.leftover) !== requestId.leftover &&
        !idHolders.has(set.headers)
      if (id !== undefined && !isGiven) {
        Reflect.set(set, 'headers', withRequestId(set.headers, requestId, id))
      }
      record.setHeaders = set.headers
      return
    }
    const names = Object.keys(setHeaders)
    if (
      names.length > 0 &&
      !names.includes(header) &&
      Object.hasOwn(setHeaders, header)
    ) {
      Reflect.defineProperty(setHeaders, header, { enumerable: true })
      idHolders.set(setHeaders, set)
    }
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
      const { set } = record
      // A wrap sees the final response, `set.headers` merged into it.
      const isFinal =
        record.seenByWrap || (set !== undefined && answersSeen.get(set))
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

  const exitRequestScope = ({ shared }: RequestRecord): void => {
    if (useAsyncLocalStorage) {
      loggerStorage.enterWith(shared.callerLogger?.deref() ?? noopRequestLogger)
    }
  }

  /**
   * Takes the dispatch's line for an instance the wrap did not see, unless
   * another instance took it first. An instance whose wrap saw the request
   * then only finalizes its record. The `set` a hook gets stands for the
   * dispatch until the record holds one.
   */
  const claimLine = (record: RequestRecord, set: object): void => {
    const dispatch = record.set ?? set
    if (!lineOwners.has(dispatch)) {
      lineOwners.set(dispatch, instance)
    }
  }

  /**
   * Elysia can run the wrap of one instance and the hooks of another, which
   * alone get the `set` of the dispatch. Another app that a hook handed the
   * request to has a `set` of its own.
   */
  const tellSiblings = (
    { instances = {}, seenByWrap, shared }: RequestRecord,
    set: ResponseSet
  ): void => {
    if (shared.wraps <= (seenByWrap ? 1 : 0)) {
      return
    }
    for (const key of Object.keys(instances)) {
      const sibling = shared.records[key] as RequestRecord | undefined
      if (sibling) {
        sibling.set ??= set
        sibling.instances ??= instances
      }
    }
  }

  /**
   * Called from the hooks that Elysia runs for the routes of this instance
   * alone, while the wrap of each instance sees every request of the app.
   */
  const claimAmongWraps = (record: RequestRecord, set: object): void => {
    record.isOwn = true
    if (record.seenByWrap && record.shared.wraps > 1) {
      claimLine(record, set)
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
    const { set } = record
    if (set && isContested(record)) {
      if (record.isOwn) {
        // Elysia runs the last hook of another instance even after an error.
        claimLine(record, set)
      } else {
        const headers = keptHeaders(responseHeaders)
        answersSeen.set(set, { headers, status: givenStatus })
        if (!lineOwners.has(set)) {
          // Elysia skipped the hooks from which another instance takes the
          // line, all but the last.
          record.finishLate = () => {
            claimLine(record, set)
            finishRequest(request, record, givenStatus, headers)
          }
          const finishAfterHooks = async (): Promise<void> => {
            await afterResponseHooks()
            record.finishLate?.()
          }
          handOffEarly(record, holdFlushes(finishAfterHooks()))
          return
        }
      }
    }
    const status = record.shared.isUpgraded
      ? SWITCHING_PROTOCOLS_STATUS
      : givenStatus
    record.phase = 'closed'
    const { error: thrown } = record
    record.error = undefined
    const answered = threwAnswer(thrown)
    const error = answered ? undefined : thrown
    const owner = lineOwners.get(set ?? record)
    if (owner !== undefined && owner !== instance) {
      try {
        logger.finalizeRequest(
          request,
          { beforeTime: record.shared.startedAt },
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
      ? getRequestScopedLogger(request)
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

  /**
   * Keeps the body of a generator in its request's logger scope, which the
   * hooks leave when they write the line. They cannot return a wrapper for
   * it: with `aot: false` Elysia then skips the app's later hooks. An iterator
   * can answer several requests, so its methods are replaced only once.
   */
  const scopeBody = (request: Request, handled: unknown): void => {
    const body = asStatusResponse(handled)?.response ?? handled
    if (!useAsyncLocalStorage || !isIterator(body)) {
      return
    }
    const log = getRequestScopedLogger(request)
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
    set: ResponseSet,
    status: number,
    responseHeaders?: Headers
  ): void => {
    // Only the last hook of this instance may have run.
    record.set ??= set
    openRequestScope(request, record, set, true)
    claimLine(record, set)
    const seen = answersSeen.get(set)
    finishRequest(
      request,
      record,
      seen?.status ?? status,
      seen ? seen.headers : responseHeaders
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
    claimLine(record, set)
    exitRequestScope(record)
    let status = SERVER_ERROR_STATUS
    let headers: Headers | undefined
    let failure: unknown
    try {
      const handled = await pending
      scopeBody(request, handled)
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

  /** Closes a request the wrap did not see with what its handler returned. */
  const finishReturned = (
    request: Request,
    record: RequestRecord,
    set: ResponseSet,
    returned: unknown
  ): void => {
    scopeBody(request, returned)
    if (returned instanceof Promise) {
      handOffEarly(record, finishWhenSettled(request, record, set, returned))
      return
    }
    finishUnwrapped(
      request,
      record,
      set,
      resolveHandledStatus(set.status, returned),
      headersToMap(returned, set.headers)
    )
  }

  const closeUnwrappedLater = (
    request: Request,
    record: RequestRecord,
    set: ResponseSet
  ): void => {
    const closeIfStillOpen = async (): Promise<void> => {
      await afterResponseHooks()
      if (record.phase === 'closed') {
        return
      }
      finishUnwrapped(request, record, set, resolveHandledStatus(set.status))
    }
    handOffEarly(record, holdFlushes(closeIfStillOpen()))
  }

  const openJob = (name: string) => {
    const request = syntheticRequest('JOB', name)
    const record = openDispatch(request)
    try {
      openRequestScope(request, record, { headers: {} })
    } catch (failure) {
      reportFormatError(failure, onSinkError)
    }
    return { log: getRequestScopedLogger(request), record, request }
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
        } else if (successLine && !isDiscarded(record)) {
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

  const wrapFetch = (fetch: (request: Request, server: unknown) => unknown) => {
    const inner = wrapOwners.get(fetch)
    const wrapped = (request: Request, server: unknown): unknown => {
      const record = openDispatch(request)
      const { shared } = record
      record.seenByWrap = true
      shared.wraps += 1
      if (inner) {
        // No instance learns the `set` of a request that an earlier `onRequest`
        // hook answers.
        lineOwners.set(record, inner)
      }
      const respond = async (): Promise<unknown> => {
        let response: unknown
        try {
          response = withRequestIdHeader(
            record,
            await fetch(request, server),
            stamped
          )
        } catch (error) {
          // Elysia rejects when mapping an error throws again (a cookie it
          // cannot serialize, say), and the server then answers 500.
          record.error ??= error
          finishRequest(request, record, SERVER_ERROR_STATUS)
          throw error
        }
        const { returned } = shared
        shared.returned = undefined
        // The runtime neither reads nor cancels the body of a HEAD response, so
        // waiting for its end would leave the request without a line. Bun 1.3
        // does the same once the client has left.
        const sendsBody = request.method !== 'HEAD'
        // A recorded error means Elysia failed to build the stream after its
        // first pull and answered with an error response instead.
        const isPulled =
          record.phase === 'streaming' &&
          record.streamPulled &&
          record.error === undefined &&
          !request.signal.aborted
        if (sendsBody && isPulled && isIterated(response)) {
          // The body is still being produced; the stream wrapper finishes it.
          keepAnswer(record, response)
          return response
        }
        // Elysia 2 hands an `sse()` body over before its first pull, and a
        // later hook can have put another body in the place of that one.
        if (
          sendsBody &&
          response instanceof Response &&
          !shared.returnedStored
        ) {
          const live = liveStreamBody(response, isPulled)
          if (live) {
            return finishWhenBodyEnds(request, record, response, live)
          }
        }
        const sent =
          record.error === undefined
            ? fileAnswer(
                request,
                returned,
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
        ? loggerStorage.run(getRequestScopedLogger(request), respond)
        : respond()
    }
    wrapOwners.set(wrapped, instance)
    return wrapped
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
    // A scoped derive reaches one parent. This global one gives `log` to an
    // app that mounts the plugin through a setup plugin. It has its own name
    // because Elysia drops a later instance's hooks whose checksum matches a
    // merged global hook, which would remove the per-module derive below.
    .use(
      new Elysia({ name: 'Logixlysia/log' })
        .derive(({ request, route, set }) => ({
          log: routeLogger(request, set, route)
        }))
        .as('global')
    )
    .derive(({ request, set }) => ({ log: openLogger(request, set) }))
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
    .onRequest(({ request, set, store }) => {
      const record = openDispatch(request, set)
      const { shared } = record
      store.beforeTime = shared.startedAt
      record.instances = store[INSTANCES]
      tellSiblings(record, set)
      openRequestScope(request, record, set)

      if (useAsyncLocalStorage && !record.seenByWrap) {
        if (record.shared.callerLogger === undefined) {
          const caller = loggerStorage.getStore()
          record.shared.callerLogger = caller ? new WeakRef(caller) : null
        }
        loggerStorage.enterWith(getRequestScopedLogger(request))
        queueMicrotask(() => {
          // Until it has run a microtask, Bun before 1.4 keeps what a server
          // callback entered for whatever comes next: a timer or a request.
        })
      }
    })
    .onAfterHandle(({ request, response, responseValue, set }) => {
      // Elysia 2 fills only `responseValue`, and 1.x with `aot: false` only
      // `response`.
      const handled = responseValue ?? response
      const record = openRecord(request)
      keepRequestIdHeader(record, set)
      readyAnswer(record, set, handled)
      if (handled instanceof Promise) {
        readyLater(record, set, handled)
      }
      if (!record.seenByWrap) {
        finishReturned(request, record, set, handled)
        return
      }
      const body = asStatusResponse(handled)?.response ?? handled
      if (!isIterator(body)) {
        return
      }
      if (isOneTimeBody(body) && Object.isExtensible(body)) {
        followBody(request, record, body)
        return
      }
      // Not inside `status()`: Elysia sends some of these as JSON.
      if (body === handled) {
        const own = ownIterator(body)
        record.shared.returned = own
        followBody(request, record, own)
        return own
      }
    })
    .onError(({ request, error, route, set }) => {
      // The socket's hook wrote a line for it. The upgrade did not fail, and
      // can still be open here.
      if (isLoggedFailure(request, error)) {
        return
      }
      // A body that fails to parse ends the request before any derive runs.
      const record = openRecord(request)
      rememberRoute(record, route)
      const isRepeated = record.error === error
      record.error = error
      keepRequestIdHeader(record, set)
      if (record.seenByWrap) {
        return
      }
      if (record.phase === 'closed') {
        // Thrown after the line was written (a route afterHandle, a response
        // schema): a second, error line. Inside `guard()` Elysia runs this hook
        // twice for it.
        if (!isRepeated) {
          logger.handleHttpError(request, error, {
            beforeTime: record.shared.startedAt
          })
        }
        exitRequestScope(record)
      } else {
        // An instance whose wrap saw the request finishes it before the close
        // below runs, and must find the line taken. The line is taken here
        // and not earlier, in the derive: an error hook registered before
        // this instance can throw, and then no hook of this instance runs
        // again to write the line it took.
        claimLine(record, set)
        // Compiled Elysia 1.x skips a scoped afterResponse after an error, so
        // the close onAfterResponse would do is also scheduled here.
        closeUnwrappedLater(request, record, set)
      }
    })
    .onAfterResponse(context => {
      const { request, response, responseValue, set, store } = context
      const record = previousBySet.get(set) ?? openRecord(request)
      if (record.seenByWrap || record.phase === 'closed') {
        claimAmongWraps(record, set)
        return
      }
      record.instances ??= store[INSTANCES]
      tellSiblings(record, set)
      const answered = responseValue ?? response
      if (
        record.pendingHandler !== undefined &&
        record.pendingHandler === answered
      ) {
        return
      }
      // An exit that reached neither hook above (a resolve short-circuit, or an
      // error an earlier app-wide onError answered). Elysia 1.x leaves its
      // `status` helper on `context.error` when nothing was thrown.
      const error: unknown = 'error' in context ? context.error : undefined
      const isStatusHelper = 'status' in context && error === context.status
      if (error !== undefined && !isStatusHelper) {
        record.error = error
      }
      const setStatus = resolveHandledStatus(set.status)
      // After an error, `responseValue` can be a Response the client never got.
      // With `aot: false` there is only `response`, the one the client got.
      const isSent = record.error === undefined || responseValue === undefined
      const early =
        isSent && answered instanceof Response ? answered : undefined
      const status =
        setStatus === DEFAULT_STATUS && early ? early.status : setStatus
      finishUnwrapped(request, record, set, status, early?.headers)
    })
    .as(parentScope()) as Logixlysia<TFields>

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
