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
import { forgetRoute, rememberRoute, routeOf } from './context/route'
import {
  assertForkArguments,
  loggerStorage,
  noopRequestLogger,
  recordStorageMode
} from './context/storage'
import { startServer } from './extensions'
import { platformWaitUntil } from './helpers/platform-wait-until'
import { fileAnswer, holdsStoredBody, withoutPath } from './helpers/served-file'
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
import { closeLogFiles } from './output/file'
import {
  flushAll,
  holdFlushes,
  shutdownWithin,
  startDeadline
} from './output/shutdown'
import { resolveAccessLineFilter } from './sampling/access-line'
import { elapsedMs } from './utils/duration'
import { normalizeLoggedError } from './utils/error'
import { catchRejection } from './utils/hook'
import { createErrorReporter, reportFormatError } from './utils/report'
import { parseRequestUrlOnce } from './utils/request-url'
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
  response: unknown
): number => {
  const statusResponse = asStatusResponse(response)
  if (statusResponse) {
    return statusResponse.code
  }

  if (response instanceof Response && response.status !== DEFAULT_STATUS) {
    return response.status
  }

  if (setStatus === undefined || setStatus === null) {
    return DEFAULT_STATUS
  }

  return getStatusCode(setStatus)
}

/**
 * Shared by every plugin instance. Elysia keeps only the first instance's
 * `onRequest` and `wrap` (both dedupe by plugin name), so a second instance,
 * mounted in a sibling module, never sees its requests start. It opens its
 * request scope from its derive and closes them from its own route hooks. It
 * times them from the start the first instance saw, and its line replaces the
 * one the first instance's wrap would write. Instances in one dispatch reuse
 * the request id another instance chose for the same header name, and the
 * header key it wrote, so the response carries one id.
 */
const requestStarts = new WeakMap<Request, bigint>()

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
const lineOwners = new WeakMap<object, symbol>()

/**
 * What the client got, as the wrap of one instance saw it, for each dispatch
 * whose line another instance writes from its hooks. They do not see it all.
 */
const answersSeen = new WeakMap<
  object,
  { headers?: Headers; status: number } | undefined
>()

/**
 * The logger current when the hook path entered a request's scope, given
 * back when it leaves: `enterWith` runs in the caller's async context, which
 * for `app.handle()` from another handler is that handler's. Shared by every
 * instance, and set by the first, so all of them give back the same one.
 */
const callerLoggers = new WeakMap<Request, RequestScopedLogger | undefined>()

const upgradedRequests = new WeakSet<Request>()
const patchedServers = new WeakSet<object>()

/**
 * Records each request the server upgrades to a WebSocket. After an upgrade
 * Elysia hands Bun a placeholder response that carries 200, while the client
 * got 101.
 */
const trackUpgrades = (server: unknown): void => {
  if (typeof server !== 'object' || server === null) {
    return
  }
  const original: unknown = Reflect.get(server, 'upgrade')
  if (typeof original !== 'function' || patchedServers.has(server)) {
    return
  }
  patchedServers.add(server)
  Reflect.set(
    server,
    'upgrade',
    function upgrade(this: unknown, ...args: unknown[]): unknown {
      const upgraded: unknown = Reflect.apply(original, this, args)
      const [request] = args
      if (upgraded === true && request instanceof Request) {
        upgradedRequests.add(request)
      }
      return upgraded
    }
  )
}

interface ChosenRequestId {
  /** The header key, as the instance that chose the id spelled it. */
  header: string
  id: string
}

/**
 * Elysia makes one for every dispatch and hands it to each instance in it. An
 * app can assign one `headers` object from every request, so that object
 * stands for no dispatch.
 */
interface ResponseSet {
  headers: Record<string, string | number>
}

/**
 * Keyed by a dispatch's `set`, then by the lower-cased header name. Not by
 * the Request: a handler can pass its Request to another app's `handle()`, a
 * new dispatch whose plugin chooses its own id.
 */
const chosenRequestIds = new WeakMap<
  ResponseSet,
  Map<string, ChosenRequestId>
>()

/**
 * The id another instance in this dispatch already chose for the header name,
 * else one this instance chooses now under its own header key.
 */
const chooseRequestId = (
  request: Request,
  set: ResponseSet,
  config: ResolvedRequestIdConfig
): ChosenRequestId => {
  const name = config.header.toLowerCase()
  const chosen = chosenRequestIds.get(set) ?? new Map<string, ChosenRequestId>()
  const existing = chosen.get(name)
  if (existing !== undefined) {
    return existing
  }
  const choice: ChosenRequestId = {
    header: config.header,
    id: getOrCreateRequestId(request, config)
  }
  chosen.set(name, choice)
  chosenRequestIds.set(set, chosen)
  return choice
}

/** On a copy, because an app may assign one object from every request. */
const withRequestId = (
  headers: ResponseSet['headers'],
  { header, id }: ChosenRequestId
): ResponseSet['headers'] | Headers => {
  if (headers instanceof Headers) {
    const copy = new Headers(headers)
    copy.set(header, id)
    return copy
  }
  return { ...headers, [header]: id }
}

/** The dispatch whose request id a headers object holds. */
const idHolders = new WeakMap<ResponseSet['headers'], ResponseSet>()

/**
 * Puts the request id on `set.headers` as the request starts. In place, because
 * a hook may have kept the object to add a header later. On a copy when it is
 * a `Headers`, or an object that holds the id of another request because the
 * app shares it. The copy of a frozen object is frozen, so that a later write
 * to it fails as it does without the plugin.
 *
 * With `hidden`, an object without a header still counts as empty for Elysia,
 * and `withRequestIdHeader` gives the response the id.
 */
const addRequestIdHeader = (
  set: ResponseSet,
  choice: ChosenRequestId,
  hidden: boolean
): void => {
  const { headers } = set
  if (headers?.[choice.header] === choice.id) {
    return
  }
  if (
    headers &&
    (idHolders.get(headers) ?? set) === set &&
    !(headers instanceof Headers) &&
    Reflect.defineProperty(headers, choice.header, {
      configurable: true,
      enumerable: !hidden || Object.keys(headers).length > 0,
      value: choice.id,
      writable: true
    })
  ) {
    idHolders.set(headers, set)
    return
  }
  const copy = withRequestId(headers, choice)
  Reflect.set(
    set,
    'headers',
    Object.isFrozen(headers) ? Object.freeze(copy) : copy
  )
}

/**
 * Puts the request id on the response when `set.headers` hides it. With a header
 * in there Elysia builds each `Response` of the app anew. The new one has no
 * content type if the app gave none, forgets where a part of a file ends, and
 * has a proxied body read as text. The value is the one in `set.headers`, which
 * a handler can have changed or removed. An app can send one `Response` many
 * times: `stamped` holds the ones that have the id of an earlier request.
 */
const withRequestIdHeader = (
  { requestId, setHeaders }: RequestRecord,
  response: unknown,
  stamped: WeakSet<Response>
): unknown => {
  const id = requestId && setHeaders?.[requestId.header]
  if (!requestId || id === undefined || !(response instanceof Response)) {
    return response
  }
  const { header } = requestId
  try {
    if (!stamped.has(response)) {
      if (!response.headers.has(header)) {
        response.headers.set(header, `${id}`)
        stamped.add(response)
      }
      // Bun takes the headers of a `Response` as it sends it. Another app can
      // have sent this one, and what is set on it then goes nowhere.
      if (new Response(null, response).headers.has(header)) {
        return response
      }
    }
  } catch {
    // On Node the headers of a `fetch()` response cannot be changed.
  }
  try {
    const copy = new Response(response.body, response)
    copy.headers.set(header, `${id}`)
    return copy
  } catch {
    return response
  }
}

type WaitUntil = (promise: Promise<void>) => void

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

interface RequestRecord {
  error?: unknown
  /** Finishes a request that waits for another instance to take its line. */
  finishLate?: () => void
  /** The final line is written and its flush handed over, so a later line needs its own. */
  finalFlushHandedOff: boolean
  lateFlushQueued: boolean
  log?: RequestScopedLogger
  /** The promise a handler returned unawaited; the line waits for it. */
  pendingHandler?: Promise<unknown>
  phase: 'open' | 'streaming' | 'closed'
  requestId?: ChosenRequestId
  /** What the handler returned, which the wrap cannot read off the response. */
  returned?: unknown
  /** It is a `Response` with a stored body, sent as a stream of events. */
  returnedStored?: boolean
  scopeOpen: boolean
  seenByWrap: boolean
  /** Elysia 1.4 also names it for a request it did not receive. */
  server?: { requestIP?: (request: Request) => unknown } | null
  set?: ResponseSet
  /** The `set.headers` the scope opened with, the request id in it. */
  setHeaders?: ResponseSet['headers']
  startedAt: bigint
  streamPulled: boolean
  streamStatus?: number
  waitUntil?: WaitUntil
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

/** Set by the AI SDK's `toUIMessageStreamResponse()`. */
const UI_MESSAGE_STREAM_HEADER = 'x-vercel-ai-ui-message-stream'

/**
 * Whether a response with these headers is sent as a live stream of events.
 * Elysia adds what only `setHeaders` has.
 */
const isLive = (
  headers: Headers,
  setHeaders: ResponseSet['headers'] | Headers = {}
): boolean => {
  const sent = (name: string): unknown =>
    headers.get(name) ??
    (setHeaders instanceof Headers ? setHeaders.get(name) : setHeaders[name]) ??
    undefined
  const type = String(sent('content-type')).toLowerCase()
  return (
    type.startsWith('text/event-stream') ||
    type.startsWith('application/x-ndjson') ||
    sent(UI_MESSAGE_STREAM_HEADER) !== undefined
  )
}

/**
 * The body of a response sent as a live stream of events, whose end is the
 * end of the request. A JSON or HTML response never matches, nor does a file
 * or text sent under one of these types. Their `body` is never read, so the
 * runtime still sends them as it does today. An encoded body is left alone
 * because re-wrapping it can hand the client decoded bytes.
 */
const liveStreamBody = (
  response: Response
): ReadableStream<Uint8Array> | undefined => {
  const { headers } = response
  if (
    headers.has('content-encoding') ||
    !isLive(headers) ||
    holdsStoredBody(response)
  ) {
    return
  }
  const { body } = response
  return body && !body.locked ? body : undefined
}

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

/**
 * Whether a server received `request`. A client of HTTP/1.0 can leave `host`
 * out, and an app that did not start its server may not know it.
 */
const isServed = (request: Request, { server }: RequestRecord): boolean =>
  request.headers.has('host') || Boolean(server?.requestIP?.(request))

/**
 * A reader for `body`, or `undefined` when it is left to Bun, untouched. Only
 * a server can send a body that no JavaScript reads, so the answer to any other
 * request gets a reader. Nothing on a direct stream tells it from another one,
 * but Bun builds an `ArrayBufferSink` before anything else to start it.
 */
const readerOf = (
  body: ReadableStream<Uint8Array>,
  request: Request,
  record: RequestRecord
): ReadableStreamDefaultReader<Uint8Array> | undefined => {
  if (!BREAKS_DIRECT_STREAMS || !isServed(request, record)) {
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
 * Passes what `reader` gives through unchanged and calls `onEnd` once, when
 * it ends, fails or is cancelled.
 */
const observeBody = (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onEnd: (thrown?: unknown) => void
): ReadableStream<Uint8Array> => {
  let ended = false
  const end = (thrown?: unknown): void => {
    if (!ended) {
      ended = true
      onEnd(thrown)
    }
  }
  return new ReadableStream<Uint8Array>({
    cancel: async reason => {
      try {
        await reader.cancel(reason)
      } finally {
        end()
      }
    },
    pull: async controller => {
      let next: Awaited<ReturnType<typeof reader.read>>
      try {
        next = await reader.read()
      } catch (error) {
        end(streamFailure(error))
        controller.error(error)
        return
      }
      if (next.done) {
        end()
        controller.close()
        return
      }
      if (!isTextOrBytes(next.value)) {
        end(
          new TypeError(
            `The response stream sent a chunk of type ${typeof next.value}, which is neither text nor bytes`
          )
        )
      }
      controller.enqueue(next.value)
    }
  })
}

const ITERATOR_METHODS = new Set(['next', 'return', 'throw'])

const isGeneratorObject = (
  value: unknown
): value is AsyncIterable<unknown> | Iterable<unknown> =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { next?: unknown }).next === 'function' &&
  (Symbol.asyncIterator in value || Symbol.iterator in value)

/**
 * Whether no other request can answer with this iterator. Elysia 2 hands the
 * hooks a branch of the generator, which is an object without a prototype.
 */
const isOneTimeBody = (value: unknown): value is AsyncIterator<unknown> =>
  types.isGeneratorObject(value) ||
  (isGeneratorObject(value) && Object.getPrototypeOf(value) === null)

/**
 * Elysia uses a `ReadableStream` yielded first as the whole body and never
 * pulls the generator again. A `Response` yielded anywhere, or a stream
 * yielded later, is encoded like any other chunk. Only the first value can
 * take the response over.
 */
const takesOverResponse = (first: unknown): boolean =>
  first instanceof ReadableStream

/**
 * Pulls a handler's generator, inside the request's logger scope when
 * `useAsyncLocalStorage` is on. Elysia pulls every value after the first
 * from a ReadableStream `pull`, which Bun 1.3.14 runs in the context of
 * whoever reads the body rather than the one the wrap entered, so the
 * body would otherwise lose `useLogger()` after its first `yield`.
 */
type RunInScope = <T>(pull: () => T) => T

const runUnscoped: RunInScope = pull => pull()

/** Resolves once Elysia has run the `afterResponse` hooks of this turn. */
const afterResponseHooks = (): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  setImmediate(() => {
    setImmediate(resolve)
  })
  return promise
}

const runInLoggerScope =
  (logger: RequestScopedLogger): RunInScope =>
  pull =>
    loggerStorage.run(logger, pull)

/** Whose logger the body of a generator gets that was returned to the hooks. */
const bodyLoggers = new WeakMap<object, RequestScopedLogger>()

const returnRecordingError = async (
  record: RequestRecord,
  iterator: AsyncIterator<unknown>
): Promise<void> => {
  try {
    await iterator.return?.()
  } catch (error) {
    record.error ??= streamFailure(error)
    throw error
  }
}

const returnSyncRecordingError = (
  record: RequestRecord,
  iterator: Iterator<unknown>
): void => {
  try {
    iterator.return?.()
  } catch (error) {
    record.error ??= streamFailure(error)
    throw error
  }
}

const wrapAsyncStream = async function* wrapAsyncStream(
  record: RequestRecord,
  source: AsyncIterable<unknown>,
  runInScope: RunInScope,
  onSettled: () => void
): AsyncGenerator<unknown, unknown> {
  record.streamPulled = true
  const iterator = source[Symbol.asyncIterator]()
  const scoped: AsyncIterator<unknown> = {
    next: (...args) => runInScope(() => iterator.next(...args)),
    return: iterator.return?.bind(iterator),
    throw: iterator.throw?.bind(iterator)
  }
  try {
    const first = await scoped.next()
    if (first.done) {
      return first.value
    }
    if (takesOverResponse(first.value)) {
      record.phase = 'open'
    }
    yield first.value
    return yield* { [Symbol.asyncIterator]: () => scoped }
  } catch (error) {
    record.error = streamFailure(error)
    throw error
  } finally {
    // A body cancelled before its first read parks this generator at the
    // `yield` above, outside the delegation, so forward the cancel by hand
    // (a no-op on a source that already finished). The request settles even
    // when the source's own cleanup throws.
    try {
      await returnRecordingError(record, iterator)
    } finally {
      onSettled()
    }
  }
}

const wrapSyncStream = function* wrapSyncStream(
  record: RequestRecord,
  source: Iterable<unknown>,
  runInScope: RunInScope,
  onSettled: () => void
): Generator<unknown, unknown> {
  record.streamPulled = true
  const iterator = source[Symbol.iterator]()
  const scoped: Iterator<unknown> = {
    next: (...args) => runInScope(() => iterator.next(...args)),
    return: iterator.return?.bind(iterator),
    throw: iterator.throw?.bind(iterator)
  }
  try {
    const first = scoped.next()
    if (first.done) {
      return first.value
    }
    if (takesOverResponse(first.value)) {
      record.phase = 'open'
    }
    yield first.value
    return yield* { [Symbol.iterator]: () => scoped }
  } catch (error) {
    record.error = streamFailure(error)
    throw error
  } finally {
    try {
      returnSyncRecordingError(record, iterator)
    } finally {
      onSettled()
    }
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
    const written: Iterable<[string, unknown]> =
      setHeaders instanceof Headers ? setHeaders : Object.entries(setHeaders)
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
  const records = new WeakMap<Request, RequestRecord>()
  const previousBySet = new WeakMap<object, RequestRecord>()
  const stamped = new WeakSet<Response>()
  const instance = Symbol('logixlysia')
  const openRecord = (request: Request): RequestRecord => {
    const existing = records.get(request)
    if (existing) {
      return existing
    }
    let startedAt = requestStarts.get(request)
    if (startedAt === undefined) {
      startedAt = process.hrtime.bigint()
      requestStarts.set(request, startedAt)
    }
    const record: RequestRecord = {
      finalFlushHandedOff: false,
      lateFlushQueued: false,
      phase: 'open',
      scopeOpen: false,
      seenByWrap: false,
      startedAt,
      streamPulled: false
    }
    records.set(request, record)
    return record
  }
  const findWaitUntil = (): WaitUntil | undefined =>
    options.config?.waitUntil ?? platformWaitUntil()
  const contextStore = createRequestContextStore(key =>
    key instanceof Request ? openRecord(key) : keyOf(key)
  )

  // Late hooks must still see the closed record. Only a new dispatch replaces it.
  const openDispatch = (request: Request, set?: ResponseSet): RequestRecord => {
    const previous = records.get(request)
    previous?.finishLate?.()
    // An instance whose sibling wrote the line can still have an open record.
    const nextDispatch = set && previous?.set && previous.set !== set
    if (
      previous &&
      (previous.phase === 'closed' ||
        (nextDispatch && previous.phase !== 'streaming'))
    ) {
      // An unwrapped error may still be waiting for its afterResponse hook.
      if (previous.set) {
        previousBySet.set(previous.set, previous)
      }
      rememberRoute(previous, routeOf(request))
      records.delete(request)
      // A later instance must not clear the new dispatch's route or clock.
      if (requestStarts.get(request) === previous.startedAt) {
        requestStarts.delete(request)
        callerLoggers.delete(request)
        upgradedRequests.delete(request)
        forgetRoute(request)
      }
    }
    const record = openRecord(request)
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
  const enrichers = resolveEnrichers(options.config?.enrichers)
  const onSinkError = options.config?.onError
  const reportWaitUntilFailure = (error: unknown): void =>
    reportWaitUntilError(error, onSinkError)
  const flushWithinDeadline = async (timeoutMs: number): Promise<void> => {
    const deadline = startDeadline(timeoutMs)
    try {
      await flushAll(options, deadline.signal)
    } finally {
      deadline.dispose()
    }
  }
  const handOffFlush = (record: RequestRecord, generation = 0): void => {
    const waitUntil = record.waitUntil ?? findWaitUntil()
    if (!waitUntil) {
      return
    }
    const flush = { generation, running: true }
    try {
      const answer: unknown = waitUntil(
        handOffFlushes.run(flush, async () => {
          try {
            await flushWithinDeadline(
              options.config?.flushTimeoutMs ?? DEFAULT_FLUSH_TIMEOUT_MS
            )
          } finally {
            flush.running = false
          }
        })
      )
      catchRejection(answer, reportWaitUntilFailure)
    } catch (error) {
      reportWaitUntilFailure(error)
    }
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
    if (
      !record.finalFlushHandedOff ||
      record.lateFlushQueued ||
      parent?.running === true ||
      (parent?.generation ?? -1) >= LAST_LATE_FLUSH_GENERATION
    ) {
      return
    }
    const generation = parent === undefined ? 0 : parent.generation + 1
    record.lateFlushQueued = true
    queueMicrotask(() => {
      record.lateFlushQueued = false
      handOffFlush(record, generation)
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
  const isExcluded = (request: Request): boolean =>
    isExcludedRequest(sinks, request)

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
    const timing = { beforeTime: record.startedAt, dispatch: record }
    const outcome = baseLogger.log(
      level,
      request,
      error === undefined ? { context, message } : { context, error, message },
      timing
    )
    if (outcome === 'written') {
      handOffLateFlush(record)
    }
  }

  const logger = {
    ...baseLogger,
    debug: (
      request: Request,
      message: string,
      context?: Record<string, unknown>
    ) => {
      emitCustomLog('DEBUG', request, message, context)
    },
    error: (
      request: Request,
      message: string,
      context?: Record<string, unknown>
    ) => {
      emitCustomLog('ERROR', request, message, context)
    },
    info: (
      request: Request,
      message: string,
      context?: Record<string, unknown>
    ) => {
      emitCustomLog('INFO', request, message, context)
    },
    warn: (
      request: Request,
      message: string,
      context?: Record<string, unknown>
    ) => {
      emitCustomLog('WARNING', request, message, context)
    }
  }

  // Elysia 2 deep-merges a later instance's state into an earlier one's
  // object of the same key, which would swap this logger's methods for the
  // later instance's. A tagged object is stored by reference instead.
  Object.defineProperty(logger, Symbol.toStringTag, { value: 'Logixlysia' })

  const getRequestScopedLogger = (request: Request): RequestScopedLogger => {
    const record = openRecord(request)
    if (record.log) {
      return record.log
    }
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
      enumerable: false,
      value: (): boolean => record.phase === 'closed'
    })
    record.log = log
    return log
  }
  Object.defineProperty(logger, REQUEST_LOGGER, {
    enumerable: false,
    value: getRequestScopedLogger
  })

  /**
   * Opened once per request: from `onRequest`, from `runJob`, or, for a later
   * instance whose `onRequest` Elysia drops, from its derive.
   */
  const openRequestScope = (
    request: Request,
    record: RequestRecord,
    set: ResponseSet
  ): void => {
    if (record.scopeOpen) {
      return
    }
    record.scopeOpen = true
    if (!record.seenByWrap && record.set) {
      answersSeen.set(record.set, undefined)
    }
    logger.beginRequest(request)
    if (requestIdConfig) {
      const choice = chooseRequestId(request, set, requestIdConfig)
      record.requestId = choice
      contextStore.pinContext(request, { requestId: choice.id })
      // Set at the start as well as at close: a short-circuited request
      // never reaches the later hooks, and the wrap runs after the Response
      // exists.
      addRequestIdHeader(
        set,
        choice,
        // The answer to an upgrade gets its headers from `set` alone.
        record.seenByWrap && !request.headers.has('upgrade')
      )
    }
    record.setHeaders = set.headers

    if (enrichers && !isExcluded(request)) {
      applyRequestEnrichers(enrichers, contextStore, request, onSinkError)
    }
  }

  /**
   * Puts the request id on the headers object a handler assigned over the one
   * the id was written to, and shows the id in one that got another header.
   */
  const keepRequestIdHeader = (
    { requestId, setHeaders }: RequestRecord,
    set: ResponseSet
  ): void => {
    if (!requestId) {
      return
    }
    if (setHeaders !== set.headers) {
      Reflect.set(set, 'headers', withRequestId(set.headers, requestId))
    } else if (
      Object.keys(setHeaders).length > 0 &&
      Object.hasOwn(setHeaders, requestId.header)
    ) {
      Reflect.defineProperty(setHeaders, requestId.header, { enumerable: true })
    }
  }

  /**
   * Everything the exits share once the status is known: echo the request id,
   * run the response-phase enrichers, and resolve tail sampling — all before
   * the request's final log line, so it and any replayed records see the same
   * context. Returns the timing store for that final line.
   *
   * The id goes to the headers object the request began with. One a handler
   * assigned later is only read, because an app may share it between requests.
   */
  const closeRequest = (
    request: Request,
    record: RequestRecord,
    status: number,
    responseHeaders?: Headers,
    error?: unknown
  ): StoreData => {
    const setHeaders = record.setHeaders ?? {}
    if (record.requestId) {
      // A handler can have frozen the object, and an assignment would throw.
      Reflect.set(setHeaders, record.requestId.header, record.requestId.id)
    }

    const store = { beforeTime: record.startedAt, dispatch: record }

    if (enrichers && enrichers.response.length > 0 && !isExcluded(request)) {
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
            isFinal && responseHeaders ? {} : (set?.headers ?? setHeaders),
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

  const exitRequestScope = (request: Request): void => {
    if (useAsyncLocalStorage) {
      loggerStorage.enterWith(callerLoggers.get(request) ?? noopRequestLogger)
    }
  }

  const emitAccessLine = (
    request: Request,
    status: number,
    store: StoreData
  ): void => {
    logger.log(levelForStatus(status), request, { status }, store)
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
    if (record.seenByWrap && set && answersSeen.has(set)) {
      answersSeen.set(set, { headers: responseHeaders, status: givenStatus })
      if (!lineOwners.has(set)) {
        // Elysia skipped the hooks from which the other instance takes the
        // line, all but the last.
        record.finishLate = () => {
          claimLine(record, set)
          finishRequest(request, record, givenStatus, responseHeaders)
        }
        const finishAfterHooks = async (): Promise<void> => {
          await afterResponseHooks()
          record.finishLate?.()
        }
        holdFlushes(finishAfterHooks())
        return
      }
    }
    const status = upgradedRequests.has(request)
      ? SWITCHING_PROTOCOLS_STATUS
      : givenStatus
    record.phase = 'closed'
    const { error: thrown } = record
    record.error = undefined
    const answered = threwAnswer(thrown)
    const error = answered ? undefined : thrown
    const owner = set && lineOwners.get(set)
    if (owner !== undefined && owner !== instance) {
      try {
        logger.finalizeRequest(
          request,
          { beforeTime: record.startedAt },
          status,
          error
        )
      } catch (failure) {
        reportFormatError(failure, onSinkError)
      }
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
      if (!isExcluded(request)) {
        // A thrown status() still takes its message from its body; a thrown
        // Response is logged like a returned one, its body left unread.
        const thrownLine = answered
          ? Math.max(status, asStatusResponse(thrown)?.code ?? 0) >= 400 &&
            !(thrown instanceof Response)
          : thrown !== undefined
        if (thrownLine) {
          logger.handleHttpError(request, thrown, { ...store, status })
        } else if (!hidesAccessLine(request, record, status)) {
          emitAccessLine(request, status, store)
        }
      }
    } catch (failure) {
      reportFormatError(failure, onSinkError)
    }
    handOffFlush(record)
    record.finalFlushHandedOff = true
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
    finishRequest(request, record, record.streamStatus)
  }

  const wrapStream = (
    request: Request,
    record: RequestRecord,
    response: unknown
  ): unknown => {
    if (!isGeneratorObject(response)) {
      return
    }
    record.phase = 'streaming'
    // A client that disconnects while the source awaits its next value would
    // otherwise get no line until that await settles, which may be never.
    const onAbort = (): void => {
      if (record.phase === 'streaming' && record.streamStatus !== undefined) {
        finishRequest(request, record, record.streamStatus)
      }
    }
    request.signal.addEventListener('abort', onAbort, { once: true })
    const onSettled = (): void => {
      request.signal.removeEventListener('abort', onAbort)
      settleStream(request, record)
    }
    const runInScope = useAsyncLocalStorage
      ? runInLoggerScope(getRequestScopedLogger(request))
      : runUnscoped
    const wrapper =
      Symbol.asyncIterator in response
        ? wrapAsyncStream(record, response, runInScope, onSettled)
        : wrapSyncStream(record, response, runInScope, onSettled)
    // Elysia reads markers off the iterator itself: `sse(iterator)` sets the
    // one that selects event-stream framing.
    for (const key of Object.keys(response)) {
      if (!ITERATOR_METHODS.has(key)) {
        Reflect.set(wrapper, key, Reflect.get(response, key))
      }
    }
    return wrapper
  }

  /**
   * Follows a body through methods of its own. A wrapper would have to be
   * returned from the hook, and Elysia 2 then skips the app's later hooks.
   */
  const followBody = (
    request: Request,
    record: RequestRecord,
    source: AsyncIterator<unknown>
  ): void => {
    const own = {
      next: source.next.bind(source),
      return: source.return?.bind(source),
      throw: source.throw?.bind(source)
    }
    const wrapper = wrapStream(request, record, {
      ...own,
      [Symbol.asyncIterator in source ? Symbol.asyncIterator : Symbol.iterator]:
        () => own
    }) as AsyncGenerator
    for (const method of ['next', 'return', 'throw'] as const) {
      Reflect.defineProperty(source, method, {
        configurable: true,
        value: wrapper[method].bind(wrapper),
        writable: true
      })
    }
  }

  /**
   * Keeps the body of a generator in its request's logger scope, which the
   * hooks leave when they write the line. They cannot return a wrapper for
   * it: with `aot: false` Elysia then skips the app's later hooks. An iterator
   * can answer several requests, so its methods are replaced only once.
   */
  const scopeBody = (request: Request, handled: unknown): void => {
    const source = asStatusResponse(handled)?.response ?? handled
    if (!useAsyncLocalStorage || !isGeneratorObject(source)) {
      return
    }
    const log = getRequestScopedLogger(request)
    if (!bodyLoggers.has(source)) {
      for (const method of ITERATOR_METHODS) {
        const original: unknown = Reflect.get(source, method)
        if (typeof original === 'function') {
          Reflect.defineProperty(source, method, {
            configurable: true,
            value: (...args: unknown[]): unknown =>
              loggerStorage.run(bodyLoggers.get(source) ?? log, () =>
                Reflect.apply(original, source, args)
              ),
            writable: true
          })
        }
      }
    }
    bodyLoggers.set(source, log)
  }

  /**
   * Closes a request the wrap did not see: Elysia skips higher-order
   * functions with `aot: false`, and `group()` and `guard()` do not merge
   * them into the parent. The hooks then write the line.
   */
  const finishUnwrapped = (
    request: Request,
    record: RequestRecord,
    set: object,
    status: number,
    responseHeaders?: Headers
  ): void => {
    claimLine(record, set)
    const seen = answersSeen.get(set)
    finishRequest(
      request,
      record,
      seen?.status ?? status,
      seen ? seen.headers : responseHeaders
    )
    exitRequestScope(request)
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
    set: { status?: number | string },
    pending: Promise<unknown>
  ): Promise<void> => {
    record.pendingHandler = pending
    const hooksRan = holdFlushes(afterResponseHooks())
    claimLine(record, set)
    exitRequestScope(request)
    let status = SERVER_ERROR_STATUS
    let headers: Headers | undefined
    let failure: unknown
    try {
      const handled = await pending
      scopeBody(request, handled)
      status = resolveHandledStatus(set.status, handled)
      headers = handled instanceof Response ? handled.headers : undefined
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

  const closeUnwrappedLater = (
    request: Request,
    record: RequestRecord,
    set: { status?: number | string }
  ): void => {
    const closeIfStillOpen = async (): Promise<void> => {
      await afterResponseHooks()
      if (record.phase === 'closed') {
        return
      }
      const status =
        set.status === undefined || set.status === null
          ? DEFAULT_STATUS
          : getStatusCode(set.status)
      finishUnwrapped(request, record, set, status)
    }
    holdFlushes(closeIfStillOpen())
  }

  const finishJob = (
    request: Request,
    record: RequestRecord,
    status: number,
    error?: unknown,
    successLine = true,
    handOff = true
  ): void => {
    record.phase = 'closed'
    try {
      const store = closeRequest(request, record, status, undefined, error)
      if (status >= CLIENT_ERROR_STATUS) {
        logger.handleHttpError(request, error, { ...store, status })
      } else if (successLine && !isDiscarded(record)) {
        emitAccessLine(request, status, store)
      }
    } catch (failure) {
      reportFormatError(failure, onSinkError)
    }
    if (handOff) {
      handOffFlush(record)
    }
    // A fork's flush was handed over when it started and runs after this.
    record.finalFlushHandedOff = true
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
    const successLine = jobOptions?.successLine
    if (successLine !== undefined && typeof successLine !== 'boolean') {
      throw new TypeError(
        "logixlysia: runJob options.successLine must be a boolean, e.g. plugin.runJob('nightly-sync', fn, { successLine: false })"
      )
    }
    const request = syntheticRequest('JOB', name)
    const record = openDispatch(request)
    try {
      openRequestScope(request, record, { headers: {} })
    } catch (failure) {
      reportFormatError(failure, onSinkError)
    }
    const log = getRequestScopedLogger(request)
    let value: T
    try {
      value = await loggerStorage.run(log, () =>
        fn(log as RequestScopedLogger<TFields>)
      )
    } catch (error) {
      finishJob(request, record, SERVER_ERROR_STATUS, error)
      throw error
    }
    finishJob(request, record, DEFAULT_STATUS, undefined, successLine)
    return value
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

  const runForked = async (
    request: Request,
    record: RequestRecord,
    fn: (log: RequestScopedLogger) => unknown
  ): Promise<void> => {
    const log = getRequestScopedLogger(request)
    try {
      await loggerStorage.run(log, () => fn(log))
    } catch (error) {
      finishJob(request, record, SERVER_ERROR_STATUS, error, true, false)
      return
    }
    finishJob(request, record, DEFAULT_STATUS, undefined, true, false)
  }

  const flushAfter = async (lifetime: Promise<void>): Promise<void> => {
    await lifetime
    await flushWithinDeadline(
      options.config?.flushTimeoutMs ?? DEFAULT_FLUSH_TIMEOUT_MS
    )
  }

  const forkJob = (
    parent: Request,
    dispatch: RequestRecord,
    label: string,
    fn: (log: RequestScopedLogger) => unknown
  ): Promise<void> => {
    assertForkArguments(label, fn)
    const request = syntheticRequest('JOB', label)
    const record = openDispatch(request)
    try {
      openRequestScope(request, record, { headers: {} })
    } catch (failure) {
      reportFormatError(failure, onSinkError)
    }
    contextStore.pinContext(request, parentLink(parent, dispatch))
    const lifetime = runForked(request, record, fn)
    if (record.waitUntil) {
      try {
        const answer: unknown = record.waitUntil(flushAfter(lifetime))
        catchRejection(answer, reportWaitUntilFailure)
      } catch (error) {
        reportWaitUntilFailure(error)
      }
    }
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
        : readerOf(source, request, record)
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
    // A client that leaves while the source waits would otherwise get no
    // line until that wait settles, which may be never.
    const onAbort = (): void => {
      finishRequest(request, record, status, headers)
    }
    request.signal.addEventListener('abort', onAbort, { once: true })
    const finishOnEnd = (thrown?: unknown): void => {
      request.signal.removeEventListener('abort', onAbort)
      if (thrown !== undefined) {
        record.error ??= thrown
      }
      finishRequest(request, record, status, headers)
    }
    const body = observeBody(reader, finishOnEnd)
    return new Response(body, { headers, status, statusText })
  }

  const wrapFetch =
    (fetch: (request: Request, server: unknown) => unknown) =>
    (request: Request, server: unknown): unknown => {
      const record = openDispatch(request)
      record.seenByWrap = true
      const settle = async (): Promise<unknown> => {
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
        const { returned } = record
        record.returned = undefined
        // The runtime neither reads nor cancels the body of a HEAD response, so
        // waiting for its end would leave the request without a line. Bun 1.3
        // does the same once the client has left.
        const sendsBody = request.method !== 'HEAD'
        if (
          sendsBody &&
          record.phase === 'streaming' &&
          record.streamPulled &&
          record.error === undefined &&
          !request.signal.aborted
        ) {
          // The body is still being produced; the stream wrapper finishes it.
          // A recorded error means Elysia failed to build the stream after
          // its first pull and answered with an error response instead.
          record.streamStatus = responseStatus(response, missingStatus)
          return response
        }
        // Elysia 2 hands an `sse()` body over before its first pull, and a
        // later hook can have put another body in the place of that one.
        if (
          sendsBody &&
          response instanceof Response &&
          !record.returnedStored
        ) {
          const live = liveStreamBody(response)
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
        ? loggerStorage.run(getRequestScopedLogger(request), settle)
        : settle()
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
    // A scoped derive reaches one parent. This global one gives `log` to an
    // app that mounts the plugin through a setup plugin. It has its own name
    // because Elysia drops a later instance's hooks whose checksum matches a
    // merged global hook, which would remove the per-module derive below.
    .use(
      new Elysia({ name: 'Logixlysia/log' })
        .derive(({ request, route, set }) => {
          openDispatch(request, set)
          rememberRoute(request, route)
          return { log: getRequestScopedLogger(request) }
        })
        .as('global')
    )
    .derive(({ request, set }) => {
      const record = openDispatch(request, set)
      openRequestScope(request, record, set)
      return { log: getRequestScopedLogger(request) }
    })
    .onStart(({ server }): void => {
      trackUpgrades(server)
      if (server?.development === false) {
        missingStatus = NO_CONTENT_STATUS
      }
      startServer(server ?? undefined, options)
    })
    .onStop(async () => {
      await shutdownWithin(
        options,
        options.config?.flushTimeoutMs ?? DEFAULT_FLUSH_TIMEOUT_MS,
        { close: false }
      )
    })
    .onRequest(({ request, server, set, store }) => {
      const record = openDispatch(request, set)
      record.server = server
      store.beforeTime = record.startedAt
      openRequestScope(request, record, set)

      if (useAsyncLocalStorage && !record.seenByWrap) {
        if (!callerLoggers.has(request)) {
          callerLoggers.set(request, loggerStorage.getStore())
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
      if (!record.seenByWrap) {
        if (
          process.versions.bun &&
          record.requestId &&
          handled instanceof Response &&
          isServed(request, record)
        ) {
          // The server sets this header itself. With it, and with the id in
          // `set.headers`, Elysia reads the body as text and hides its failure,
          // and before 1.4 that can take Bun down.
          handled.headers.delete('transfer-encoding')
        }
        scopeBody(request, handled)
        if (handled instanceof Promise) {
          finishWhenSettled(request, record, set, handled)
          return
        }
        finishUnwrapped(
          request,
          record,
          set,
          resolveHandledStatus(set.status, handled),
          handled instanceof Response ? handled.headers : undefined
        )
        return
      }
      record.returned = handled
      record.returnedStored =
        handled instanceof Response &&
        isLive(handled.headers, set.headers) &&
        holdsStoredBody(handled)
      const sent = asStatusResponse(handled)?.response ?? handled
      if (isOneTimeBody(sent) && !Object.isFrozen(sent)) {
        followBody(request, record, sent)
        return
      }
      // An iterator written by hand can answer several requests, so each gets
      // a wrapper. Not inside `status()`: Elysia sends some of them as JSON.
      const wrapped = wrapStream(request, record, handled)
      if (wrapped !== undefined) {
        return wrapped
      }
    })
    .onError(({ request, error, route, set }) => {
      // The socket's hook wrote a line for it. The upgrade did not fail, and
      // can still be open here.
      if (isLoggedFailure(request, error)) {
        return
      }
      // A body that fails to parse ends the request before any derive runs.
      rememberRoute(request, route)
      const record = openRecord(request)
      record.error = error
      keepRequestIdHeader(record, set)
      if (record.seenByWrap) {
        return
      }
      if (record.phase === 'closed') {
        // Thrown after the line was written (a route afterHandle, a response
        // schema): a second, error line.
        logger.handleHttpError(request, error, { beforeTime: record.startedAt })
        exitRequestScope(request)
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
      const { request, response, responseValue, set } = context
      const record = previousBySet.get(set) ?? openRecord(request)
      if (record.seenByWrap || record.phase === 'closed') {
        return
      }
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
      const setStatus =
        set.status === undefined || set.status === null
          ? DEFAULT_STATUS
          : getStatusCode(set.status)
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
    await Promise.allSettled([closeTransports(options), closeLogFiles(options)])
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
