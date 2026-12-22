import { LOG_LEVELS, levelRank } from '../helpers/level'
import type { LogLevel, Transport } from '../interfaces'
import { entryTime } from '../utils/entry-time'
import { runHook } from '../utils/hook'
import { stringifyForLog } from '../utils/json'
import { REDACTED_TEXT } from '../utils/redact'
import { describeFailure, printFailure } from '../utils/report'
import { sanitizeLogText } from '../utils/sanitize'
import { settle } from '../utils/settle'
import { settlesBefore } from '../utils/settles-before'
import { jobPathOfRecord } from '../utils/synthetic-request'
import { UNSERIALIZABLE_TEXT } from '../utils/unserializable'

export const OTEL_SEVERITY: Record<LogLevel, number> = {
  DEBUG: 5,
  ERROR: 17,
  INFO: 9,
  WARNING: 13
}

const DEFAULT_FLUSH_INTERVAL_MS = 2000
export const DEFAULT_MAX_BATCH_SIZE = 20
const DEFAULT_MAX_ENTRIES_PER_REQUEST = 500
const DEFAULT_MAX_PENDING_BATCHES = 32
const MAX_CONCURRENT_REQUESTS = 16
const DEFAULT_RETRIES = 2
const REPORT_INTERVAL_MS = 5000
const DEFAULT_TIMEOUT_MS = 5000
const RETRY_BASE_DELAY_MS = 250
const RETRY_JITTER_MIN = 0.5
const MAX_RETRY_AFTER_MS = 30_000
/** The longest a `Retry-After` holds a queue's own sends. */
const MAX_RETRY_HOLD_MS = 3_600_000
/** `setTimeout` runs a timer above 2^31 - 1 ms after 1 ms. */
const MAX_TIMER_DELAY_MS = 2_147_483_647
const MILLIS_PER_SECOND = 1000
const HTTP_REDIRECT_MIN = 300
const HTTP_BAD_REQUEST = 400
const HTTP_REQUEST_TIMEOUT = 408
const HTTP_PAYLOAD_TOO_LARGE = 413
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_SERVER_ERROR_MIN = 500
const ERROR_BODY_PREVIEW_LENGTH = 200
const DEBUG_TRANSPORT_ERRORS_ENV = 'LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS'
const ERROR_BODY_MAX_READ = 1024
const SUCCESS_BODY_MAX_READ = 1_048_576
const FLATTEN_MAX_DEPTH = 3

export interface BatchTransportOptions {
  /**
   * How long (ms) an entry waits in the buffer before it is sent. While
   * `maxConcurrentRequests` requests are in flight, it goes out as soon as
   * one returns.
   * @default 2000
   */
  flushIntervalMs?: number
  /**
   * Entries buffered before a send starts without waiting for the interval.
   * While `maxConcurrentRequests` requests are in flight, the batch goes out
   * as soon as one returns.
   * @default 20
   */
  maxBatchSize?: number
  /**
   * How many requests may be in flight at once, from 1 to 16. With more than
   * one, a full batch goes out while earlier requests are still on the wire,
   * which raises throughput to a distant backend; batches can then arrive
   * out of the order they were logged in.
   * @default 1
   */
  maxConcurrentRequests?: number
  /**
   * The most entries one request carries. Lower it for a backend with a
   * per-request item limit. The Sentry adapter defaults to 100.
   * @default 500
   */
  maxEntriesPerRequest?: number
  /**
   * Bound on the entries that wait behind the requests in flight, as a
   * multiple of `maxBatchSize`: at most `maxPendingBatches × maxBatchSize`
   * entries wait, and entries beyond that are dropped and reported. A new
   * entry that outranks the quietest waiting entry takes the place of the
   * oldest entry at that level instead.
   * @default 32
   */
  maxPendingBatches?: number
  /**
   * The lowest level this transport receives; quieter records skip it and are
   * not counted as dropped. Leave it out to receive every level.
   */
  minLevel?: LogLevel
  /**
   * Called with how many entries were lost and why: `queue-full` when too many
   * were already waiting, `send-failed` when a request failed after retries
   * or the process exited before they were sent,
   * `rejected` when the backend answered with success and said it did not
   * store part of the batch, or answered 413 to one record of a batch that
   * was split, `closed` when the transport closed: for a
   * `log()` after `close()`, and for the entries a close still held at its
   * deadline. Add up `count` for a running total.
   */
  onDropped?: (info: {
    count: number
    reason: 'closed' | 'queue-full' | 'rejected' | 'send-failed'
  }) => void
  /**
   * Called when a request fails after retries, or when entries are dropped
   * because too many were already waiting. Failures of a request that a
   * `log()` or `flush()` call started are rejected to that caller instead.
   * When omitted, failures go to stderr, rate limited to once every 5
   * seconds. To see every transport failure in one place, forward them to
   * the function you give `config.onError`, as
   * `error => handle({ error, sink: 'transport' })`.
   */
  onError?: (error: unknown) => void
  /**
   * Retry attempts on network errors and on 408, 429 and 5xx responses. The
   * OTLP-based adapters (OTLP, HyperDX, PostHog logs) retry only 408, 429 and
   * 502 to 504.
   * @default 2
   */
  retries?: number
  /**
   * Per-request timeout in milliseconds.
   * @default 5000
   */
  timeout?: number
}

/** A {@link Transport} that batches entries and can be flushed on demand. */
export interface AdapterTransport extends Transport {
  // The signature without an argument keeps `promise.then(transport.flush)`
  // type-checking for a promise of any type.
  /**
   * Stops accepting entries, then flushes the ones already accepted.
   * Idempotent. If `signal` aborts first, the request in flight is aborted,
   * a retry sleep ends, and every entry still held is given up: one
   * `onDropped({ count, reason: 'closed' })` covers them all, and the
   * promise rejects with how many there were.
   */
  close: (() => Promise<void>) &
    ((options?: { signal?: AbortSignal }) => Promise<void>)
  /**
   * Sends any buffered entries immediately. Call before process exit. If
   * `signal` aborts first, it resolves without waiting further: the request
   * in flight is left to finish, and what is still buffered goes out on the
   * interval timer. Read `signal.aborted` to tell the two apart.
   */
  flush: (() => Promise<void>) &
    ((options?: { signal?: AbortSignal }) => Promise<void>)
}

/** One record, as the transport received it. */
export interface LogEntry {
  level: LogLevel
  /** Empty for an access line; `entryText` names it from `meta`. */
  message: string
  /** A plain JSON copy of what was logged, taken when `log` was called. */
  meta: Record<string, unknown>
  /** When the record was logged, or when the transport received it if the caller did not say. */
  timestamp: Date
}

const snapshotValue = (value: unknown): unknown => {
  const json = stringifyForLog(value)
  if (json === '') {
    return
  }
  return JSON.parse(json) as unknown
}

export const snapshotMeta = (
  meta: Record<string, unknown>
): Record<string, unknown> => {
  const entries: [string, unknown][] = []
  for (const [key, value] of Object.entries(meta)) {
    const copy = snapshotValue(value)
    if (copy !== undefined) {
      entries.push([key, copy])
    }
  }
  // fromEntries defines own properties, so an own `__proto__` key in the
  // logged data stays a key instead of reaching the setter.
  return Object.fromEntries(entries)
}

export const recordService = (entry: LogEntry): string | undefined => {
  const { service } = entry.meta
  return typeof service === 'string' && service !== '' ? service : undefined
}

export const stripTrailingSlashes = (url: string): string => {
  let end = url.length
  while (end > 0 && url[end - 1] === '/') {
    end -= 1
  }
  return url.slice(0, end)
}

export const envString = (name: string): string | undefined => {
  const value = process.env[name]
  return value && value.length > 0 ? value : undefined
}

export const transportError = (
  adapter: string,
  detail: string,
  options?: ErrorOptions
): Error => new Error(`[logixlysia] ${adapter} transport: ${detail}`, options)

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//iu
const URL_USERINFO = /^(?<scheme>[a-z][a-z0-9+.-]*:\/\/)?.*@/isu
const URL_QUERY_OR_FRAGMENT_MARK = /[?#]/u

const withoutUserinfo = (url: string): string =>
  url.replace(URL_USERINFO, '$<scheme><redacted>@')

// Some intake APIs take their key in the query string, so everything after
// the first `?` or `#` is hidden. A raw `?` or `#` inside a password looks the
// same as that mark, so when an `@` follows it the end of the userinfo is
// unknown and only the scheme is kept.
const withoutCredentials = (url: string): string => {
  const markIndex = url.search(URL_QUERY_OR_FRAGMENT_MARK)
  if (markIndex === -1) {
    return withoutUserinfo(url)
  }
  if (url.includes('@', markIndex + 1)) {
    return `${URL_SCHEME.exec(url)?.[0] ?? ''}<redacted>`
  }
  return `${withoutUserinfo(url.slice(0, markIndex))}${url.charAt(markIndex)}<redacted>`
}

export const tryParseUrl = (value: string): URL | undefined =>
  URL.canParse(value) ? new URL(value) : undefined

export const resolveEndpoint = (name: string, url: string): string => {
  const parsed = tryParseUrl(url)
  if (!parsed) {
    throw transportError(
      name,
      `invalid endpoint URL '${withoutCredentials(url)}'`
    )
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw transportError(
      name,
      `endpoint must use http or https, got '${parsed.protocol}'`
    )
  }
  return parsed.toString()
}

interface Endpoint {
  authorization?: string
  url: string
}

/** The raw value when it is not valid percent-encoding. */
export const decodeOrKeep = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Node's `fetch` rejects a URL that carries credentials, so they travel as Basic auth. */
const splitCredentials = (url: string): Endpoint => {
  const parsed = new URL(url)
  if (!(parsed.username || parsed.password)) {
    return { url }
  }
  const credentials = `${decodeOrKeep(parsed.username)}:${decodeOrKeep(parsed.password)}`
  parsed.username = ''
  parsed.password = ''
  return {
    authorization: `Basic ${Buffer.from(credentials).toString('base64')}`,
    url: parsed.toString()
  }
}

const hasAuthorizationHeader = (headers: Record<string, string>): boolean =>
  Object.keys(headers).some(key => key.toLowerCase() === 'authorization')

const NANOS_PER_MILLI = 1_000_000n

/** Unix-epoch nanoseconds as a string, the timestamp shape OTLP and Loki expect. */
export const toUnixNanos = (date: Date): string =>
  String(BigInt(date.getTime()) * NANOS_PER_MILLI)

const sleepWithoutHolding = (ms: number): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  setTimeout(resolve, ms).unref?.()
  return promise
}

/** Entries a backend said it did not store, in a response that otherwise succeeded. */
export interface RejectedEntries {
  count: number
  /** The backend's own explanation, when it gave one. */
  detail?: string
}

export interface PostWithRetryInput {
  body: string | Uint8Array<ArrayBuffer>
  headers: Record<string, string>
  /** A 2xx status that means the backend stored none of the batch. */
  failureStatus?: number
  name: string
  /**
   * Reads a 400 response's whole body for entries a backend dropped from a
   * push it otherwise stored. A count means the batch was delivered with
   * that many rejected; `undefined` fails it as before.
   */
  partial?: (body: string) => RejectedEntries | undefined
  /** Reads a successful response; see `HttpTransportInput.rejected`. */
  rejected?: (response: unknown) => RejectedEntries | undefined
  retries: number
  /** Which error statuses get another try; 408, 429 and 5xx without it. */
  retryableStatus?: (status: number) => boolean
  /** Aborts the request in flight and ends the retries; an abort is not retried. */
  signal?: AbortSignal
  /**
   * Waits out the delay before a retry. Without it the wait does not hold
   * the process open.
   */
  sleep?: (ms: number) => Promise<void>
  timeout: number
  url: string
}

const DELTA_SECONDS_REGEX = /^\d+$/u

const parseRetryAfterMs = (value: string): number | undefined => {
  const trimmed = value.trim()
  if (DELTA_SECONDS_REGEX.test(trimmed)) {
    return Number(trimmed) * MILLIS_PER_SECOND
  }
  // `Date.parse` is lenient enough to read `"+5"` and `"5.5"` as dates in
  // 2001, so a date already in the past is no hint at all rather than a delay
  // of zero, which would retry with no backoff.
  const at = Date.parse(trimmed)
  if (Number.isNaN(at)) {
    return
  }
  const delta = at - Date.now()
  return delta > 0 ? delta : undefined
}

/** The delay a `Retry-After` header asks for, uncapped; `undefined` without one. */
const retryAfterOf = (response: Response | undefined): number | undefined => {
  const header = response?.headers.get('retry-after')
  const ms = header ? parseRetryAfterMs(header) : undefined
  return ms === undefined ? undefined : Math.max(ms, 0)
}

export const resolveRetryDelay = (
  response: Response | undefined,
  attempt: number
): number => {
  const retryAfterMs = retryAfterOf(response)
  if (retryAfterMs !== undefined) {
    return Math.min(retryAfterMs, MAX_RETRY_AFTER_MS)
  }
  return (
    RETRY_BASE_DELAY_MS * (attempt + 1) * (RETRY_JITTER_MIN + Math.random())
  )
}

const readPreviewChunks = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: TextDecoder,
  text: string,
  bytesRead: number
): Promise<string> => {
  if (bytesRead >= ERROR_BODY_MAX_READ) {
    return text
  }
  const { done, value } = await reader.read()
  if (done) {
    return text
  }
  return readPreviewChunks(
    reader,
    decoder,
    text + decoder.decode(value, { stream: true }),
    bytesRead + value.byteLength
  )
}

const readErrorPreview = async (response: Response): Promise<string> => {
  const reader = response.body?.getReader()
  if (!reader) {
    return ''
  }
  let text = ''
  try {
    text = await readPreviewChunks(reader, new TextDecoder(), '', 0)
  } catch {
    text = ''
  } finally {
    await settle(reader.cancel())
  }
  return text
}

const readWholeChunks = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: TextDecoder,
  text: string,
  bytesRead: number
): Promise<string | undefined> => {
  const { done, value } = await reader.read()
  if (done) {
    return text
  }
  const total = bytesRead + value.byteLength
  if (total > SUCCESS_BODY_MAX_READ) {
    return
  }
  return readWholeChunks(
    reader,
    decoder,
    text + decoder.decode(value, { stream: true }),
    total
  )
}

/** The whole body, or `undefined` when it is longer than the limit or unreadable. */
const readWholeBody = async (
  response: Response
): Promise<string | undefined> => {
  const reader = response.body?.getReader()
  if (!reader) {
    return ''
  }
  try {
    return await readWholeChunks(reader, new TextDecoder(), '', 0)
  } catch {
    return undefined
  } finally {
    await settle(reader.cancel())
  }
}

/** What `read` says was rejected, when it is a positive whole count; a throw counts as nothing. */
const checkedRejected = (
  read: () => RejectedEntries | undefined
): RejectedEntries | undefined => {
  let result: RejectedEntries | undefined
  try {
    result = read()
  } catch {
    return
  }
  const count = result?.count
  if (
    !(
      result &&
      typeof count === 'number' &&
      Number.isInteger(count) &&
      count > 0
    )
  ) {
    return
  }
  return typeof result.detail === 'string'
    ? {
        count,
        detail: sanitizeLogText(
          result.detail.slice(0, ERROR_BODY_PREVIEW_LENGTH)
        )
      }
    : { count }
}

const readRejected = async (
  response: Response,
  hook: NonNullable<PostWithRetryInput['rejected']>
): Promise<RejectedEntries | undefined> => {
  const text = await readWholeBody(response)
  if (text === undefined) {
    return
  }
  return checkedRejected(() => hook(JSON.parse(text)))
}

/** A network failure's code: Bun's `code`, Node's `cause.code`, or the error name. */
const failureCode = (fetchError: unknown): string | undefined => {
  if (typeof fetchError !== 'object' || fetchError === null) {
    return
  }
  const { cause, code, name } = fetchError as Record<string, unknown>
  const causeCode =
    typeof cause === 'object' && cause !== null
      ? (cause as Record<string, unknown>).code
      : undefined
  return [code, causeCode, name].find(
    (value): value is string => typeof value === 'string'
  )
}

/** The error for a failed response; its body shows only when debugging. */
const httpErrorOf = (
  name: string,
  status: number,
  body: string,
  debugging: boolean
): Error => {
  const detail = debugging
    ? sanitizeLogText(body.slice(0, ERROR_BODY_PREVIEW_LENGTH))
    : ''
  // Not enumerable, so the error a user's onError or stderr sees is unchanged.
  return Object.defineProperty(
    new Error(
      `[logixlysia] ${name} transport: HTTP ${status}${
        detail ? ` — ${detail}` : ''
      }`
    ),
    'status',
    { value: status }
  )
}

const isRedirect = (status: number): boolean =>
  status >= HTTP_REDIRECT_MIN && status < HTTP_BAD_REQUEST

/** Releases a redirect's body and returns its error, which is not retried. */
const redirectError = async (
  name: string,
  response: Response
): Promise<Error> => {
  if (response.body) {
    await settle(response.body.cancel())
  }
  // The Location stays out of the error: it can hold a key in its query.
  return transportError(
    name,
    `HTTP ${response.status}, a redirect, which is not followed`
  )
}

const isRetryableStatus = (status: number): boolean =>
  status === HTTP_REQUEST_TIMEOUT ||
  status === HTTP_TOO_MANY_REQUESTS ||
  status >= HTTP_SERVER_ERROR_MIN

const attemptPost = async (
  input: PostWithRetryInput,
  attempt: number
): Promise<RejectedEntries | undefined> => {
  const retryOrRethrow = async (
    error: Error,
    delayMs: number
  ): Promise<RejectedEntries | undefined> => {
    if (attempt >= input.retries || input.signal?.aborted) {
      throw error
    }
    await (input.sleep ?? sleepWithoutHolding)(delayMs)
    return attemptPost(input, attempt + 1)
  }

  input.signal?.throwIfAborted()
  const timeout = AbortSignal.timeout(input.timeout)
  let response: Response
  try {
    response = await fetch(input.url, {
      body: input.body,
      headers: input.headers,
      method: 'POST',
      // A followed redirect could carry the credentials to another host.
      // 'manual' hands back the 3xx so it fails once, by its status, instead
      // of as a network error that is retried.
      redirect: 'manual',
      signal: input.signal ? AbortSignal.any([input.signal, timeout]) : timeout
    })
  } catch (fetchError) {
    // The rejection and its cause can hold the full endpoint URL, query
    // string included, so neither travels with the error.
    const code = failureCode(fetchError)
    return retryOrRethrow(
      transportError(
        input.name,
        code ? `request failed (${code})` : 'request failed'
      ),
      resolveRetryDelay(undefined, attempt)
    )
  }
  if (response.ok && response.status !== input.failureStatus) {
    if (input.rejected) {
      return readRejected(response, input.rejected)
    }
    if (response.body) {
      await settle(response.body.cancel())
    }
    return
  }
  if (isRedirect(response.status)) {
    throw await redirectError(input.name, response)
  }
  // Some backends quote the request's credentials back in an error body, so
  // the body reaches an error only when debugging asks for it.
  const debugging = envString(DEBUG_TRANSPORT_ERRORS_ENV) === '1'
  let body: string
  if (input.partial && response.status === HTTP_BAD_REQUEST) {
    const whole = await readWholeBody(response)
    const { partial } = input
    const rejected =
      whole === undefined ? undefined : checkedRejected(() => partial(whole))
    if (rejected) {
      return debugging ? rejected : { count: rejected.count }
    }
    body = whole ?? ''
  } else {
    body = await readErrorPreview(response)
  }
  const httpError = httpErrorOf(input.name, response.status, body, debugging)
  if (!(input.retryableStatus ?? isRetryableStatus)(response.status)) {
    throw httpError
  }
  const retryAfterMs = retryAfterOf(response)
  if (retryAfterMs !== undefined) {
    // The queue reads it to hold its own sends; not enumerable, like `status`.
    Object.defineProperty(httpError, 'retryAfterMs', { value: retryAfterMs })
    if (retryAfterMs > MAX_RETRY_AFTER_MS) {
      throw httpError
    }
  }
  return retryOrRethrow(httpError, resolveRetryDelay(response, attempt))
}

export const postWithRetry = (
  input: PostWithRetryInput
): Promise<RejectedEntries | undefined> => attemptPost(input, 0)

const isPayloadTooLarge = (error: unknown): boolean =>
  error instanceof Error &&
  'status' in error &&
  error.status === HTTP_PAYLOAD_TOO_LARGE

/**
 * Posts `entries`, and on a 413 posts each half on its own, the first half
 * first so order holds. A record too large by itself is rejected when it came
 * out of a split, so the rest still counts as delivered; on its own it fails.
 */
const postSplittingOn413 = async (
  entries: LogEntry[],
  post: (entries: LogEntry[]) => Promise<RejectedEntries | undefined>,
  split: boolean
): Promise<RejectedEntries | undefined> => {
  try {
    const rejected = await post(entries)
    // A part's count is bounded by the part, so a backend that over-reports
    // one half cannot claim records the other half delivered.
    return (
      rejected && {
        ...rejected,
        count: Math.min(rejected.count, entries.length)
      }
    )
  } catch (error) {
    if (!isPayloadTooLarge(error)) {
      throw error
    }
    if (entries.length === 1) {
      if (!split) {
        throw error
      }
      return { count: 1, detail: `HTTP ${HTTP_PAYLOAD_TOO_LARGE}` }
    }
    const middle = Math.ceil(entries.length / 2)
    const first = await postSplittingOn413(entries.slice(0, middle), post, true)
    const second = await postSplittingOn413(entries.slice(middle), post, true)
    if (!(first && second)) {
      return first ?? second
    }
    return {
      count: first.count + second.count,
      detail: first.detail || second.detail || undefined
    }
  }
}

export interface BatchQueue {
  close: (options?: { signal?: AbortSignal }) => Promise<void>
  flush: (options?: { signal?: AbortSignal }) => Promise<void>
  push: (entry: LogEntry) => Promise<void> | undefined
}

/** Entries taken from the buffer for one request, kept until they end. */
interface Batch {
  /** Aborts this batch's request and retry sleep when it is given up. */
  controller: AbortController
  ended: boolean
  entries: LogEntry[]
  /** `holdsBegun` when this batch's current attempt started. */
  holdsAtAttempt: number
  /** How many entries had left the buffer before this batch. */
  start: number
}

type BatchEnd =
  | { outcome: 'closed' }
  | { outcome: 'delivered'; rejected?: RejectedEntries }
  | { outcome: 'failed' }

/** A `flush()`, `close()`, `log()` or timer waiting on a drain. */
interface DrainCaller {
  /** The first failure of a send the drain started. */
  failure?: unknown
  /**
   * A `flush()` or `close()` sends through a `Retry-After` hold and a spent
   * exit budget; a drain the interval timer or a `log()` started stops at
   * either.
   */
  explicit: boolean
  waiting: boolean
}

export const createQueueReporter = (
  name: string,
  onError?: (error: unknown) => void
): ((error: unknown) => boolean) => {
  let lastReportedAt = 0

  return error => {
    if (onError) {
      runHook(() => onError(error))
      return true
    }

    const now = Date.now()
    if (now - lastReportedAt < REPORT_INTERVAL_MS) {
      return false
    }
    lastReportedAt = now
    printFailure(
      `[logixlysia] ${name} transport failed: ${describeFailure(error)}`
    )
    return true
  }
}

const notifyDropped = (
  onDropped: BatchTransportOptions['onDropped'],
  count: number,
  reason: 'closed' | 'queue-full' | 'rejected' | 'send-failed'
): void => {
  runHook(() => onDropped?.({ count, reason }))
}

/** The longest a process waits for its adapters while it is about to exit. */
const EXIT_SEND_TIMEOUT_MS = 5000
/**
 * `beforeExit` firings in a row that may send. A listener that logs on every
 * firing would otherwise keep the process alive one round trip at a time.
 */
const MAX_EXIT_SENDS = 3
/**
 * How long after the event loop first empties the adapters may still send
 * before exit. The budget above starts over when the process keeps running,
 * and the adapter's own sockets can look like that, so this never does.
 */
const EXIT_SEND_WINDOW_MS = 10_000

interface HeldQueue {
  /** Sends what the queue holds, and gives up its requests when `signal` aborts. */
  send: (signal: AbortSignal) => Promise<void>
  /** Reports what the queue still holds as lost, for a process that exits now. */
  giveUp: () => void
  /** Takes the count of entries logged after the process began to exit. */
  takeLate: () => number
  /** Reports `count` entries logged after the process began to exit as lost. */
  giveUpLate: (count: number) => void
}

/**
 * Queues that hold entries, buffered or in flight. Their interval timer and
 * retry sleeps are unref'd, so a process whose event loop empties would
 * otherwise exit without them.
 */
const heldQueues = new Set<HeldQueue>()
/** Queues that took entries after `exit`, reported once all held ones are. */
const lateQueues = new Set<HeldQueue>()
let exitListenersAdded = false

/**
 * The send before exit, shared by every queue. Once `spent`, a queue starts
 * no send on its own, and a drain the timer or a `log()` started stops, so
 * nothing it starts can hold a process that is exiting. The budget starts
 * over if the process keeps running. Once `over`, no round starts again.
 */
const exitBudget = {
  closesAt: 0,
  deadlineAt: 0,
  over: false,
  sends: 0,
  spent: false
}

const entriesText = (count: number): string =>
  count === 1 ? '1 entry' : `${count} entries`

let stillRunning: ReturnType<typeof setTimeout> | undefined

/**
 * Starts the budget over if the process keeps running: an unref'd timer
 * fires only while something else holds the event loop open. Once exit
 * sending is over, it only lets the queues send on their own again.
 */
const resetIfStillRunning = (): void => {
  clearTimeout(stillRunning)
  stillRunning = setTimeout(() => {
    exitBudget.spent = false
    if (!exitBudget.over) {
      exitBudget.deadlineAt = 0
      exitBudget.sends = 0
    }
  }, 1)
  stillRunning.unref?.()
}

const sendHeldEntries = async (): Promise<void> => {
  // Monotonic, so a wall clock set back cannot stretch the bounds.
  const now = performance.now()
  // From the first firing, held entries or not: a script that flushed and
  // then kept running must not get a window that opens later.
  exitBudget.closesAt ||= now + EXIT_SEND_WINDOW_MS
  if (heldQueues.size === 0 || exitBudget.over) {
    return
  }
  exitBudget.deadlineAt ||= now + EXIT_SEND_TIMEOUT_MS
  const left = Math.min(exitBudget.deadlineAt, exitBudget.closesAt) - now
  if (left <= 0 || exitBudget.sends >= MAX_EXIT_SENDS) {
    // Holds nothing open: if the process ends now, the `exit` listener
    // reports what is left; if it keeps running, the interval timers send it.
    exitBudget.spent = true
    resetIfStillRunning()
    return
  }
  // The next round's own requests hold the loop open, so the timer the last
  // round left must not read them as the process running on.
  clearTimeout(stillRunning)
  exitBudget.sends += 1
  const deadline = new AbortController()
  // A referenced timer, not `AbortSignal.timeout`: Bun 1.3 exits after
  // `beforeExit` unless a handle is open when the listener returns, and a
  // queue's first request starts a microtask later.
  const timer = setTimeout(() => {
    // Before the abort, so a hook that logs while requests are given up
    // starts no send that outlives the budget. A backend that did not answer
    // in time is not tried again before exit.
    exitBudget.spent = true
    exitBudget.over = true
    deadline.abort()
  }, left)
  try {
    await Promise.allSettled(
      Array.from(heldQueues, queue => queue.send(deadline.signal))
    )
  } finally {
    clearTimeout(timer)
    resetIfStillRunning()
  }
}

/** Set at `exit`, before any loss is reported: a queue takes no more entries. */
let processExited = false

const reportHeldAtExit = (): void => {
  processExited = true
  for (const queue of heldQueues) {
    queue.giveUp()
  }
  // One more pass for what the reports' own hooks logged, to any queue. The
  // counts are taken before any of its hooks run, so what they log is never
  // reported, whatever the order of the queues, and a hook cannot run forever.
  const late = Array.from(lateQueues, queue => ({
    count: queue.takeLate(),
    queue
  }))
  lateQueues.clear()
  for (const { count, queue } of late) {
    queue.giveUpLate(count)
  }
}

const holdBeforeExit = (queue: HeldQueue): void => {
  heldQueues.add(queue)
  if (
    exitListenersAdded ||
    typeof process === 'undefined' ||
    typeof process.on !== 'function'
  ) {
    return
  }
  exitListenersAdded = true
  // Not a signal: signals belong to the application. `beforeExit` fires each
  // time the event loop empties, which is not always the end, so it only
  // sends; `exit` is the end but runs no async work, so it only reports.
  process.on('beforeExit', sendHeldEntries)
  process.on('exit', reportHeldAtExit)
}

export const createBatchQueue = (input: {
  flushIntervalMs: number
  maxBatchSize: number
  maxConcurrentRequests?: number
  maxEntriesPerRequest?: number
  maxPendingBatches?: number
  name: string
  onDropped?: BatchTransportOptions['onDropped']
  onError?: (error: unknown) => void
  send: (
    entries: LogEntry[],
    retry: { signal: AbortSignal; sleep: (ms: number) => Promise<void> }
  ) => Promise<RejectedEntries | ReturnType<() => void>>
}): BatchQueue => {
  let buffer: LogEntry[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Each batch on the wire or sleeping before a retry, and its send, settled. */
  const inFlight = new Map<Batch, Promise<void>>()
  let dropped = 0
  /** When `push` last reported drops itself, with no send in flight to do it. */
  let dropsReportedAt = 0
  /** Entries that left the buffer: taken into a batch, or given up by a close. */
  let taken = 0
  let callers = 0
  let closed = false
  /** Entries logged after the process exited, by a hook the exit report ran. */
  let loggedAfterExit = 0
  /**
   * Until then the queue starts no send on its own, as a `Retry-After` asked.
   * On the monotonic clock: the wall clock can be set back during a hold.
   */
  let heldUntil = 0
  /** How many `Retry-After` answers have set the hold so far. */
  let holdsBegun = 0
  const onHold = (): boolean => performance.now() < heldUntil
  /** Whether the queue starts no send on its own: a hold, or a spent exit budget. */
  const holdsOwnSends = (): boolean => onHold() || exitBudget.spent
  const sleeping = new Set<ReturnType<typeof setTimeout>>()

  const report = createQueueReporter(input.name, input.onError)
  const reportDrops = createQueueReporter(input.name, input.onError)
  const maxWaiting =
    (input.maxPendingBatches ?? DEFAULT_MAX_PENDING_BATCHES) *
    input.maxBatchSize
  const maxPerRequest = input.maxEntriesPerRequest ?? maxWaiting
  const maxConcurrent = input.maxConcurrentRequests ?? 1

  const takeBatch = (): Batch => {
    const entries = buffer.slice(0, maxPerRequest)
    buffer = buffer.slice(maxPerRequest)
    const batch = {
      controller: new AbortController(),
      ended: false,
      entries,
      holdsAtAttempt: holdsBegun,
      start: taken
    }
    taken += entries.length
    return batch
  }

  /**
   * Whether every entry that was waiting or in flight when a flush took
   * `target` has ended. Batches can end out of order, so a batch that started
   * before `target` keeps it open until it ends itself.
   */
  const reached = (target: number): boolean => {
    if (taken < target) {
      return false
    }
    for (const batch of inFlight.keys()) {
      if (!batch.ended && batch.start < target) {
        return false
      }
    }
    return true
  }

  const reportDropped = (): void => {
    if (dropped === 0) {
      return
    }
    const count = dropped
    dropped = 0
    const reported = reportDrops(
      new Error(
        `[logixlysia] ${input.name} transport: ${count} entries dropped while ${maxWaiting} were already waiting`
      )
    )
    if (!reported) {
      dropped += count
    }
  }

  const reportRejected = (sent: number, rejected: RejectedEntries): void => {
    const count = Math.min(rejected.count, sent)
    notifyDropped(input.onDropped, count, 'rejected')
    report(
      new Error(
        `[logixlysia] ${input.name} transport: backend rejected ${count} of ${sent} entries${
          rejected.detail ? ` — ${rejected.detail}` : ''
        }`
      )
    )
  }

  /**
   * Ends a batch: delivered, with what the backend said it rejected; failed
   * after its retries; or given up by a close. A batch ends once. A later
   * call for it does nothing and returns false, so a response that lands
   * after a close gave its batch up is not counted again.
   */
  const endBatch = (batch: Batch, end: BatchEnd): boolean => {
    if (batch.ended) {
      return false
    }
    batch.ended = true
    // A request already on the wire when the hold began says nothing
    // about the backend's answer to a request sent after it.
    if (
      end.outcome === 'delivered' &&
      onHold() &&
      batch.holdsAtAttempt === holdsBegun
    ) {
      heldUntil = 0
      if (timer) {
        // It was armed for the end of the hold.
        clearTimeout(timer)
        armTimer()
      }
    }
    if (end.outcome === 'failed') {
      notifyDropped(input.onDropped, batch.entries.length, 'send-failed')
    } else if (end.outcome === 'delivered' && end.rejected) {
      reportRejected(batch.entries.length, end.rejected)
    }
    return true
  }

  const setCallers = (count: number): void => {
    const held = callers > 0
    callers = count
    if (held === callers > 0) {
      return
    }
    for (const sleeper of sleeping) {
      if (callers > 0) {
        sleeper.ref?.()
      } else {
        sleeper.unref?.()
      }
    }
  }

  /**
   * Runs `work` for a caller who awaits it. A retry sleep holds the process
   * open only while there is such a caller, whichever send it belongs to.
   */
  const awaited = async (work: () => Promise<void>): Promise<void> => {
    setCallers(callers + 1)
    try {
      await work()
    } finally {
      setCallers(callers - 1)
    }
  }

  const sleep = async (ms: number, signal: AbortSignal): Promise<void> => {
    const { promise, resolve }: PromiseWithResolvers<void> =
      Promise.withResolvers()
    const sleeper = setTimeout(resolve, ms)
    if (callers === 0) {
      sleeper.unref?.()
    }
    const wake = (): void => {
      clearTimeout(sleeper)
      resolve()
    }
    sleeping.add(sleeper)
    signal.addEventListener('abort', wake, { once: true })
    try {
      await promise
    } finally {
      sleeping.delete(sleeper)
      signal.removeEventListener('abort', wake)
    }
  }

  const runSend = async (batch: Batch, background: boolean): Promise<void> => {
    try {
      await Promise.resolve()
      if (batch.ended) {
        return
      }
      const { signal } = batch.controller
      const rejected = await input.send(batch.entries, {
        signal,
        sleep: async ms => {
          await sleep(ms, signal)
          batch.holdsAtAttempt = holdsBegun
        }
      })
      endBatch(batch, { outcome: 'delivered', rejected: rejected || undefined })
    } catch (error) {
      const retryAfterMs =
        typeof error === 'object' && error !== null
          ? (error as { retryAfterMs?: unknown }).retryAfterMs
          : undefined
      if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {
        holdsBegun += 1
        // A shorter answer from a request that was already in flight does not
        // cut short a longer hold.
        heldUntil = Math.max(
          heldUntil,
          performance.now() + Math.min(retryAfterMs, MAX_RETRY_HOLD_MS)
        )
      }
      if (endBatch(batch, { outcome: 'failed' })) {
        if (!background) {
          throw error
        }
        report(error)
      }
    } finally {
      inFlight.delete(batch)
      if (exitBudget.over && batch.controller.signal.aborted) {
        // A request the exit deadline gave up holds the event loop until it
        // closes, so the budget may have started over on its account. Ask
        // again now that it is gone, before anything here starts a send.
        exitBudget.spent = true
        resetIfStillRunning()
      }
      while (
        buffer.length >= input.maxBatchSize &&
        inFlight.size < maxConcurrent &&
        !holdsOwnSends()
      ) {
        startSend(true)
      }
      if (buffer.length === 0 && inFlight.size === 0) {
        heldQueues.delete(held)
      }
      reportDropped()
    }
  }

  /** Sends the next batch. A background send reports its own failure. */
  const startSend = (background: boolean): Promise<void> => {
    const batch = takeBatch()
    const send = runSend(batch, background)
    inFlight.set(batch, settle(send))
    return send
  }

  /**
   * Waits for a send that a `flush()`, `close()` or `log()` started. Its
   * failure goes to that caller while it waits, and is reported like one the
   * queue started on its own once the caller stopped waiting.
   */
  const keepFailure = async (
    send: Promise<void>,
    caller: DrainCaller
  ): Promise<void> => {
    try {
      await send
    } catch (error) {
      if (caller.waiting) {
        caller.failure ??= error
      } else {
        report(error)
      }
    }
  }

  /** Whether an entry before `target` is waiting and a request slot is free. */
  const canSendBefore = (target: number): boolean =>
    taken < target && buffer.length > 0 && inFlight.size < maxConcurrent

  /**
   * Sends until every entry before `target` has ended, or until `signal`
   * aborts.
   */
  const drainUntil = async (
    target: number,
    signal: AbortSignal | undefined,
    caller: DrainCaller
  ): Promise<void> => {
    if (reached(target)) {
      return
    }
    if (!caller.explicit && holdsOwnSends()) {
      // The drain cleared the interval timer, and a push during the wait may
      // have armed it again. During a hold it next fires when the hold ends;
      // once the exit budget is spent, after the usual interval, which fires
      // only if the process keeps running.
      clearTimeout(timer)
      armTimer(
        onHold()
          ? Math.min(heldUntil - performance.now(), MAX_TIMER_DELAY_MS)
          : input.flushIntervalMs
      )
      return
    }
    while (canSendBefore(target)) {
      keepFailure(startSend(false), caller)
    }
    const finished = await settlesBefore(
      Promise.race(inFlight.values()),
      signal
    )
    if (finished && !signal?.aborted) {
      return drainUntil(target, signal, caller)
    }
  }

  /**
   * Sends everything waiting or in flight now, and rethrows the first failure
   * of a send it started.
   */
  const drain = async (
    explicit: boolean,
    signal?: AbortSignal
  ): Promise<void> => {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
    const caller: DrainCaller = { explicit, waiting: true }
    try {
      await drainUntil(taken + buffer.length, signal, caller)
    } finally {
      caller.waiting = false
    }
    if (caller.failure !== undefined) {
      throw caller.failure
    }
  }

  const flushFromTimer = async (): Promise<void> => {
    try {
      await drain(false)
    } catch (error) {
      report(error)
    }
  }

  const armTimer = (delayMs = input.flushIntervalMs): void => {
    timer = setTimeout(flushFromTimer, delayMs)
    timer.unref?.()
  }

  const flush = (options?: { signal?: AbortSignal }): Promise<void> =>
    awaited(async () => {
      try {
        await drain(true, options?.signal)
      } finally {
        // A flush that stopped at its deadline cleared the interval timer;
        // what it left buffered goes out on the timer, as in normal running.
        if (buffer.length > 0 && !timer) {
          armTimer()
        }
      }
    })

  /**
   * Ends the batches on the wire or sleeping before a retry, and aborts their
   * requests and sleeps. Returns how many entries they held.
   */
  const endInFlight = (): number => {
    let count = 0
    for (const batch of inFlight.keys()) {
      if (endBatch(batch, { outcome: 'closed' })) {
        count += batch.entries.length
      }
      batch.controller.abort()
    }
    return count
  }

  /**
   * Gives up everything the queue still holds: the buffer and the batches in
   * flight. Reports them once and returns how many.
   */
  const abandon = (reason: 'closed' | 'send-failed'): number => {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
    let count = buffer.length
    taken += buffer.length
    buffer = []
    count += endInFlight()
    heldQueues.delete(held)
    if (count > 0) {
      notifyDropped(input.onDropped, count, reason)
    }
    return count
  }

  /**
   * Sends everything waiting or in flight, and calls `giveUp` when `signal`
   * aborts. Returns how many entries it gave up.
   */
  const sendOrGiveUp = async (
    signal: AbortSignal | undefined,
    giveUp: () => number
  ): Promise<number> => {
    let lost = 0
    // Gives up in the turn the deadline passes, before a response that
    // lands in that turn can end the batch.
    const stop = (): void => {
      lost = giveUp()
    }
    if (signal?.aborted) {
      stop()
      return lost
    }
    signal?.addEventListener('abort', stop, { once: true })
    try {
      await awaited(() => drain(true, signal))
    } catch (error) {
      if (lost === 0) {
        throw error
      }
    } finally {
      signal?.removeEventListener('abort', stop)
    }
    return lost
  }

  const close = async (options?: { signal?: AbortSignal }): Promise<void> => {
    closed = true
    const lost = await sendOrGiveUp(options?.signal, () => abandon('closed'))
    if (lost > 0) {
      throw transportError(
        input.name,
        `close gave up on ${lost} entries at its deadline`
      )
    }
  }

  const giveUpInFlight = (): number => {
    const count = endInFlight()
    if (count > 0) {
      notifyDropped(input.onDropped, count, 'send-failed')
    }
    return count
  }

  /**
   * Sends what the queue holds while the process is about to exit. At the
   * deadline it gives up only the requests in flight: the process may keep
   * running, and what is still buffered goes out on the interval timer.
   */
  const sendOnExit = async (signal: AbortSignal): Promise<void> => {
    try {
      const lost = await sendOrGiveUp(signal, giveUpInFlight)
      if (lost > 0) {
        report(
          transportError(
            input.name,
            `gave up on ${entriesText(lost)} in flight when the process was about to exit`
          )
        )
      }
    } catch (error) {
      report(error)
    } finally {
      if (buffer.length > 0 && !timer) {
        armTimer()
      }
    }
  }

  const reportLost = (lost: number): void => {
    if (lost > 0) {
      report(
        transportError(
          input.name,
          `could not send ${entriesText(lost)} before the process exited`
        )
      )
    }
  }

  const held: HeldQueue = {
    giveUp: () => {
      reportLost(abandon('send-failed'))
    },
    giveUpLate: count => {
      if (count > 0) {
        notifyDropped(input.onDropped, count, 'send-failed')
        reportLost(count)
      }
    },
    send: sendOnExit,
    takeLate: () => {
      const count = loggedAfterExit
      loggedAfterExit = 0
      return count
    }
  }

  /**
   * No waiting entry ranks below this. Entries that leave can only raise the
   * real minimum, so the bound stays true without being updated for them.
   */
  let quietestBound = Number.POSITIVE_INFINITY

  /** Where the oldest entry at the quietest waiting level is, when `level` outranks it. */
  const findQuieter = (level: LogLevel): number | undefined => {
    // Without this, a full queue of errors is read whole for each new error.
    if (levelRank(level) <= quietestBound) {
      return
    }
    let quietest = Number.POSITIVE_INFINITY
    let index: number | undefined
    for (const [position, waiting] of buffer.entries()) {
      const rank = levelRank(waiting.level)
      if (rank < quietest) {
        quietest = rank
        index = position
      }
      if (rank === quietestBound) {
        break
      }
    }
    quietestBound = quietest
    return levelRank(level) > quietest ? index : undefined
  }

  const isFull = (): boolean =>
    (inFlight.size > 0 || holdsOwnSends()) && buffer.length >= maxWaiting

  const countDropped = (): void => {
    dropped += 1
    notifyDropped(input.onDropped, 1, 'queue-full')
    // With nothing in flight no send ends to report this, during a
    // `Retry-After` wait or once the exit budget is spent.
    if (
      inFlight.size === 0 &&
      Date.now() - dropsReportedAt >= REPORT_INTERVAL_MS
    ) {
      dropsReportedAt = Date.now()
      reportDropped()
    }
  }

  /** Whether an entry gets a place; one that does not is counted here. */
  const admits = (level: LogLevel): boolean => {
    if (closed) {
      notifyDropped(input.onDropped, 1, 'closed')
      return false
    }
    if (processExited) {
      loggedAfterExit += 1
      lateQueues.add(held)
      return false
    }
    if (isFull() && findQuieter(level) === undefined) {
      countDropped()
      return false
    }
    return true
  }

  const push = (entry: LogEntry): Promise<void> | undefined => {
    if (!admits(entry.level)) {
      return
    }
    // Copied only for an entry that has a place: during an outage most have
    // none, and the copy is the expensive part of logging. It runs the
    // caller's getters and `toJSON`, which can throw or log here themselves,
    // so nothing is evicted before it and the place is checked again after.
    const copied = { ...entry, meta: snapshotMeta(entry.meta) }
    if (!admits(entry.level)) {
      return
    }
    const evicted = isFull() ? findQuieter(entry.level) : undefined
    if (evicted !== undefined) {
      buffer.splice(evicted, 1)
    }
    quietestBound = Math.min(quietestBound, levelRank(entry.level))
    buffer.push(copied)
    if (evicted !== undefined) {
      countDropped()
    }
    holdBeforeExit(held)
    if (!timer) {
      armTimer()
    }
    if (buffer.length >= input.maxBatchSize) {
      return inFlight.size < maxConcurrent && !holdsOwnSends()
        ? drain(false)
        : undefined
    }
  }

  return { close, flush, push }
}

export interface HttpTransportInput {
  /**
   * Turns one batch into the request body. It runs once per request, and a
   * throw fails that request and reports its entries as `send-failed`.
   */
  body: (entries: LogEntry[]) => string
  /** Sent with every request, for example `Content-Type` and credentials. */
  headers: Record<string, string>
  /** Labels this transport in error messages. */
  name: string
  /**
   * Batching, retry, timeout, queue and `minLevel` settings. Pass the options
   * your caller gave you straight through.
   */
  options: BatchTransportOptions
  /**
   * Reads a successful response for entries the backend did not store. It
   * receives the parsed JSON body; a body that is not JSON is taken as
   * nothing rejected. Rejected entries are not retried: they are reported
   * to `onDropped` with reason `rejected`, and to `onError`.
   */
  rejected?: (response: unknown) => RejectedEntries | undefined
  /** Where each batch is POSTed. Must be an `http:` or `https:` URL. */
  url: string
}

// The global CompressionStream, because the zlib module cannot be loaded in
// a CommonJS bundle.
const gzip = async (text: string): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(
    await new Response(
      new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
    ).arrayBuffer()
  )

const headersFrom = (name: string, value: string): Headers =>
  new Headers([[name, value]])

// Headers never change after creation, so a header fetch refuses would fail
// every batch as `request failed (TypeError)`. The platform's own check is
// used so the rule is exactly what fetch applies; its message and the caught
// error are dropped because either may quote the value.
const assertSendableHeaders = (
  adapter: string,
  headers: Record<string, string>
): void => {
  // A JavaScript caller may leave headers out, which sends none.
  for (const [name, value] of Object.entries(headers ?? {})) {
    try {
      headersFrom(name, value)
    } catch {
      try {
        headersFrom(name, '')
      } catch {
        throw transportError(
          adapter,
          `header name '${name}' is not a valid HTTP header name`
        )
      }
      throw transportError(
        adapter,
        `header '${name}' has a value that is not valid in an HTTP header (a line break, a NUL or a character above U+00FF)`
      )
    }
  }
}

/**
 * `createHttpTransport` for a built-in adapter whose backend may answer
 * `failureStatus`, a 2xx status, when it stored none of the batch (that
 * status fails the batch like an HTTP error and is not retried), or a 400
 * that `partial` reads as some entries dropped from a push it otherwise
 * stored.
 */
export const createAdapterTransport = (
  input: HttpTransportInput,
  backend: {
    /** Gzips each request body and sends `Content-Encoding: gzip`. */
    compression?: 'gzip' | 'none'
    /** A 2xx status that means the backend stored none of the batch. */
    failureStatus?: number
    partial?: PostWithRetryInput['partial']
    retryableStatus?: PostWithRetryInput['retryableStatus']
  } = {}
): AdapterTransport => {
  const { authorization, url } = splitCredentials(
    resolveEndpoint(input.name, input.url)
  )
  const gzipped = backend.compression === 'gzip'
  const withAuthorization =
    authorization === undefined || hasAuthorizationHeader(input.headers)
      ? input.headers
      : { ...input.headers, authorization }
  const headers = gzipped
    ? {
        ...Object.fromEntries(
          Object.entries(withAuthorization).filter(
            ([name]) => name.toLowerCase() !== 'content-encoding'
          )
        ),
        'Content-Encoding': 'gzip'
      }
    : withAuthorization
  assertSendableHeaders(input.name, headers)

  const positiveInteger = (name: string, value: number): number => {
    if (!Number.isInteger(value) || value < 1) {
      throw transportError(
        input.name,
        `${name} must be a positive integer, got ${value}`
      )
    }
    return value
  }

  const nonNegativeInteger = (name: string, value: number): number => {
    if (!Number.isInteger(value) || value < 0) {
      throw transportError(
        input.name,
        `${name} must be an integer at or above 0, got ${value}`
      )
    }
    return value
  }

  const millisecondsInRange = (
    name: string,
    value: number,
    min: number,
    max: number,
    { integer }: { integer: boolean }
  ): number => {
    const inRange = !Number.isNaN(value) && value >= min && value <= max
    if (!inRange || (integer && !Number.isInteger(value))) {
      throw transportError(
        input.name,
        `${name} must be a ${integer ? 'whole number' : 'number'} of milliseconds from ${min} to ${max}, got ${value}`
      )
    }
    return value
  }

  const { minLevel } = input.options
  if (minLevel !== undefined && !LOG_LEVELS.includes(minLevel)) {
    throw transportError(
      input.name,
      `minLevel must be one of ${LOG_LEVELS.join(', ')}, got ${String(minLevel)}`
    )
  }

  const maxBatchSize = positiveInteger(
    'maxBatchSize',
    input.options.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE
  )
  const maxEntriesPerRequest = positiveInteger(
    'maxEntriesPerRequest',
    input.options.maxEntriesPerRequest ?? DEFAULT_MAX_ENTRIES_PER_REQUEST
  )

  const retries = nonNegativeInteger(
    'retries',
    input.options.retries ?? DEFAULT_RETRIES
  )
  // AbortSignal.timeout rejects fractions, and 0 would abort every request.
  const timeout = millisecondsInRange(
    'timeout',
    input.options.timeout ?? DEFAULT_TIMEOUT_MS,
    1,
    MAX_TIMER_DELAY_MS,
    { integer: true }
  )
  const flushIntervalMs = millisecondsInRange(
    'flushIntervalMs',
    input.options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS,
    0,
    MAX_TIMER_DELAY_MS,
    { integer: false }
  )
  const maxPendingBatches = positiveInteger(
    'maxPendingBatches',
    input.options.maxPendingBatches ?? DEFAULT_MAX_PENDING_BATCHES
  )
  const maxConcurrentRequests = input.options.maxConcurrentRequests ?? 1
  if (
    !Number.isInteger(maxConcurrentRequests) ||
    maxConcurrentRequests < 1 ||
    maxConcurrentRequests > MAX_CONCURRENT_REQUESTS
  ) {
    throw transportError(
      input.name,
      `maxConcurrentRequests must be an integer from 1 to ${MAX_CONCURRENT_REQUESTS}, got ${maxConcurrentRequests}`
    )
  }

  const queue = createBatchQueue({
    flushIntervalMs,
    maxBatchSize,
    maxConcurrentRequests,
    maxEntriesPerRequest,
    maxPendingBatches,
    name: input.name,
    onDropped: input.options.onDropped,
    onError: input.options.onError,
    send: (entries, { signal, sleep }) =>
      postSplittingOn413(
        entries,
        async part =>
          postWithRetry({
            body: gzipped ? await gzip(input.body(part)) : input.body(part),
            failureStatus: backend.failureStatus,
            headers,
            name: input.name,
            partial: backend.partial,
            rejected: input.rejected,
            retries,
            retryableStatus: backend.retryableStatus,
            signal,
            sleep,
            timeout,
            url
          }),
        false
      )
  })

  return {
    close: queue.close,
    flush: queue.flush,
    log: (level, message, meta, details) =>
      queue.push({
        level,
        message,
        meta: meta ?? {},
        timestamp: entryTime(details?.time)
      }),
    minLevel
  }
}

/**
 * Builds a transport that POSTs batches of log entries to `url`, with the same
 * batching, retry with backoff, bounded queue, `onDropped`, `flush` and
 * `close` that the built-in adapters have. Invalid options or an invalid URL
 * throw when the transport is created.
 */
export const createHttpTransport = (
  input: HttpTransportInput
): AdapterTransport => createAdapterTransport(input)

export type FlatValue = boolean | number | string

export const isPlainObject = (
  value: unknown
): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Date)

// A plain assignment to `__proto__` would hit the prototype setter and drop the field.
const setFlat = (
  out: Record<string, FlatValue>,
  key: string,
  value: FlatValue
): void => {
  Object.defineProperty(out, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true
  })
}

const flattenInto = (
  out: Record<string, FlatValue>,
  value: unknown,
  prefix: string,
  depth: number
): void => {
  if (value === null || value === undefined) {
    return
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    setFlat(out, prefix, value)
    return
  }
  if (value instanceof Date) {
    setFlat(
      out,
      prefix,
      Number.isNaN(value.getTime()) ? UNSERIALIZABLE_TEXT : value.toISOString()
    )
    return
  }
  if (typeof value === 'bigint') {
    setFlat(out, prefix, value.toString())
    return
  }
  if (isPlainObject(value) && depth < FLATTEN_MAX_DEPTH) {
    let entries: [string, unknown][]
    try {
      entries = Object.entries(value)
    } catch {
      setFlat(out, prefix, UNSERIALIZABLE_TEXT)
      return
    }
    for (const [key, child] of entries) {
      flattenInto(out, child, prefix ? `${prefix}.${key}` : key, depth + 1)
    }
    return
  }
  const json = stringifyForLog(value)
  if (json !== '') {
    setFlat(out, prefix, json)
  }
}

export const flattenMeta = (
  meta: Record<string, unknown>
): Record<string, FlatValue> => {
  const out: Record<string, FlatValue> = {}
  flattenInto(out, meta, '', 0)
  return out
}

export const getPath = (
  meta: Record<string, unknown>,
  path: string
): unknown => {
  let current: unknown = meta
  for (const segment of path.split('.')) {
    if (!isPlainObject(current)) {
      return
    }
    current = current[segment]
  }
  return current
}

/** Where the docs put the request's user: `log.mergeContext({ userId })`. */
export const USER_ID_PATH = 'context.userId'

/**
 * An id as backends take it: a non-empty string, or a number as a string.
 * A value redaction masked, whole or in part, is no id: sent, it would make
 * every masked user one person.
 */
export const idValue = (value: unknown): string | undefined => {
  if (
    typeof value === 'string' &&
    value.length > 0 &&
    !value.includes(REDACTED_TEXT)
  ) {
    return value
  }
  if (typeof value === 'number') {
    return String(value)
  }
}

/** The status an error record is judged by: the response's, else the error's own. */
export const errorStatus = (
  meta: Record<string, unknown>
): number | undefined => {
  if (typeof meta.status === 'number') {
    return meta.status
  }
  const { error } = meta
  if (isPlainObject(error) && typeof error.status === 'number') {
    return error.status
  }
}

/**
 * A one-line text for an entry: its message, or `METHOD /path` for an access
 * line, which has no message. Falls back to the level when neither exists.
 */
export const defaultBody = (entry: LogEntry): string => {
  if (entry.message) {
    return entry.message
  }
  const { request } = entry.meta
  if (isPlainObject(request)) {
    const method = typeof request.method === 'string' ? request.method : ''
    const url = typeof request.url === 'string' ? request.url : ''
    const path =
      jobPathOfRecord(request.method, url) ?? tryParseUrl(url)?.pathname ?? url
    const body = `${method} ${path}`.trim()
    if (body) {
      return body
    }
  }
  return entry.level
}
