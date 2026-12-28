import { LOG_LEVELS, levelRank } from '../helpers/level'
import type { LogLevel, Transport } from '../interfaces'
import { describeType } from '../utils/describe'
import { entryTime } from '../utils/entry-time'
import { catchRejection, isThenable, runHook } from '../utils/hook'
import { isRecord } from '../utils/is-record'
import { plainJson, stringifyForLog, stringifyPart } from '../utils/json'
import { LineBudget } from '../utils/line-budget'
import { REDACTED_TEXT } from '../utils/redact'
import {
  createPrinter,
  createThrottle,
  hooksBehindLine,
  hooksBehindLines,
  isLoggedBy,
  NO_HOOKS,
  runBehind,
  runFailureHook,
  runOutsideHook,
  tellLosses
} from '../utils/report'
import type { HooksBehind } from '../utils/report'
import { sanitizeLogText } from '../utils/sanitize'
import { settle } from '../utils/settle'
import { onlyReads, writeOnce } from '../utils/shared-text'
import type { RecordText } from '../utils/shared-text'
import { jobPathOfRecord } from '../utils/synthetic-request'

export const OTEL_SEVERITY: Record<LogLevel, number> = {
  DEBUG: 5,
  ERROR: 17,
  INFO: 9,
  WARNING: 13
}

export const DEFAULT_MAX_BATCH_SIZE = 20
const DEFAULT_MAX_PENDING_BATCHES = 32
/** `setTimeout` runs a timer above 2^31 - 1 ms after 1 ms. */
const MAX_TIMER_DELAY_MS = 2_147_483_647
const RETRY_BASE_DELAY_MS = 250
/** A backend that asks for a longer wait gets no retry. */
const MAX_RETRY_AFTER_MS = 30_000
/** The longest a `Retry-After` holds a queue's own sends. */
const MAX_RETRY_HOLD_MS = 3_600_000
const ERROR_BODY_PREVIEW_LENGTH = 200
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

/** Half of a surrogate pair as JSON escapes it, or any other escape. */
const JSON_ESCAPE = /\\(?:(?<half>ud[89a-f][\da-f]{2})|.)/gu

/**
 * Half of a surrogate pair, which any client can put in a JSON string, becomes
 * U+FFFD: some parsers refuse it, and with it the whole batch.
 */
const withoutHalves = (json: string): string =>
  json.includes(String.raw`\ud`)
    ? json.replaceAll(JSON_ESCAPE, (escape, half?: string) =>
        half ? String.raw`\ufffd` : escape
      )
    : json

const fieldsText = (meta: Record<string, unknown>): string => {
  const plain = plainJson(meta)
  // From JavaScript it can be a list or a text, whose fields are its indexes.
  if (plain?.startsWith('{')) {
    return withoutHalves(plain)
  }
  const fields: string[] = []
  const budget = new LineBudget()
  // Each field is written on its own, so one that fails costs no other.
  for (const [key, value] of Object.entries(meta)) {
    const text = stringifyPart(value, budget)
    if (text !== '') {
      // The budget has counted what is inside an object or a list.
      const isCounted = text.startsWith('{') || text.startsWith('[')
      budget.spend(isCounted ? value : text, key)
      fields.push(`${JSON.stringify(key)}:${text}`)
    }
  }
  return withoutHalves(`{${fields.join(',')}}`)
}

export const snapshotMeta = (
  meta: Record<string, unknown>
): Record<string, unknown> =>
  JSON.parse(fieldsText(meta)) as Record<string, unknown>

export const stripTrailingSlashes = (url: string): string => {
  let end = url.length
  while (end > 0 && url[end - 1] === '/') {
    end -= 1
  }
  return url.slice(0, end)
}

export const envString = (name: string): string | undefined =>
  process.env[name] || undefined

export const transportError = (
  adapter: string,
  detail: string,
  options?: ErrorOptions
): Error => new Error(`[logixlysia] ${adapter} transport: ${detail}`, options)

/** Throws for an option that is set to anything but `true` or `false`. */
export const checkBooleans = (
  adapter: string,
  options: Record<string, unknown>
): void => {
  for (const [name, value] of Object.entries(options)) {
    if (value !== undefined && typeof value !== 'boolean') {
      throw transportError(
        adapter,
        `${name} must be true or false, got ${describeType(value)}`
      )
    }
  }
}

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//iu
const URL_USERINFO = /^(?<scheme>[a-z][a-z0-9+.-]*:\/\/)?.*@/isu

const withoutUserinfo = (url: string): string =>
  url.replace(URL_USERINFO, '$<scheme><redacted>@')

// Some intake APIs take their key in the query string, so everything after
// the first `?` or `#` is hidden. A raw `?` or `#` inside a password looks the
// same as that mark, so when an `@` follows it the end of the userinfo is
// unknown and only the scheme is kept.
const withoutCredentials = (url: string): string => {
  const mark = url.search(/[?#]/u)
  if (mark === -1) {
    return withoutUserinfo(url)
  }
  return url.includes('@', mark)
    ? `${URL_SCHEME.exec(url)?.[0] ?? ''}<redacted>`
    : `${withoutUserinfo(url.slice(0, mark))}${url.charAt(mark)}<redacted>`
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

/** The raw value when it is not valid percent-encoding. */
export const decodeOrKeep = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Unix-epoch nanoseconds as a string, the timestamp shape OTLP and Loki expect. */
export const toUnixNanos = (date: Date): string =>
  String(BigInt(date.getTime()) * 1_000_000n)

/** Entries a backend said it did not store, in a response that otherwise succeeded. */
export interface RejectedEntries {
  count: number
  /** The backend's own explanation, when it gave one. */
  detail?: string
}

/** How a backend answers, where it differs from plain HTTP. */
interface BackendAnswers {
  /** A 2xx status that means the backend stored none of the batch. */
  failureStatus?: number
  /**
   * Reads a 400 response's whole body for entries a backend dropped from a
   * push it otherwise stored. A count means the batch was delivered with
   * that many rejected; `undefined` fails it as before.
   */
  partial?: (body: string) => RejectedEntries | undefined
  /** Reads a successful response; see `HttpTransportInput.rejected`. */
  rejected?: (response: unknown) => RejectedEntries | undefined
  /** Which error statuses get another try; 408, 429 and 5xx without it. */
  retryableStatus?: (status: number) => boolean
}

export interface PostWithRetryInput extends BackendAnswers {
  body: string | Uint8Array<ArrayBuffer>
  headers: Record<string, string>
  name: string
  retries: number
  /** Aborts the request in flight and ends the retries; an abort is not retried. */
  signal?: AbortSignal
  sleep: (ms: number) => Promise<void>
  timeout: number
  url: string
}

/** The delay a `Retry-After` header asks for, uncapped; `undefined` without one. */
const retryAfterOf = (response: Response | undefined): number | undefined => {
  const value = response?.headers.get('retry-after')?.trim()
  if (!value) {
    return
  }
  // `Date.parse` is lenient enough to read `"+5"` and `"5.5"` as dates in 2001.
  const delta = /^\d+$/u.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - Date.now()
  // A date already in the past is no hint at all, and neither is a zero, which
  // is what a wait under a second rounds down to: either would retry with no
  // backoff.
  return delta > 0 ? delta : undefined
}

export const resolveRetryDelay = (
  response: Response | undefined,
  attempt: number
): number => {
  const backoff = RETRY_BASE_DELAY_MS * (attempt + 1) * (0.5 + Math.random())
  return Math.min(retryAfterOf(response) ?? backoff, MAX_RETRY_AFTER_MS)
}

/** The body up to about `limit` bytes; not `whole` when it is longer or breaks off. */
const readBody = async (
  response: Response,
  limit: number
): Promise<{ text: string; whole: boolean }> => {
  const reader = response.body?.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  const readOn = async (): Promise<boolean> => {
    const chunk = await reader?.read()
    if (!chunk || chunk.done) {
      return true
    }
    text += decoder.decode(chunk.value, { stream: true })
    size += chunk.value.byteLength
    return size < limit && readOn()
  }
  try {
    const whole = await readOn()
    return { text, whole }
  } catch {
    return { text: '', whole: false }
  } finally {
    await settle(reader?.cancel())
  }
}

/** What `read` says was rejected, when it is a positive whole count; a throw counts as nothing. */
const checkedRejected = (
  read: () => RejectedEntries | undefined
): RejectedEntries | undefined => {
  try {
    const result = read()
    catchRejection(result)
    const { count, detail } = result ?? {}
    if (!(Number.isInteger(count) && Number(count) > 0)) {
      return
    }
    return {
      count: Number(count),
      ...(typeof detail === 'string' && {
        detail: sanitizeLogText(detail.slice(0, ERROR_BODY_PREVIEW_LENGTH))
      })
    }
  } catch {
    // The hook could not read this body.
  }
}

/** Whatever was thrown, as something to read fields from. */
const asRecord = (value: unknown): Record<string, unknown> =>
  isRecord(value) ? value : {}

/** A network failure's code: Bun's `code`, Node's `cause.code`, or the error name. */
const failureCode = (error: unknown): string | undefined => {
  const { cause, code, name } = asRecord(error)
  return [code, asRecord(cause).code, name].find(
    (value): value is string => typeof value === 'string'
  )
}

const isRetryableStatus = (status: number): boolean =>
  status === 408 || status === 429 || status >= 500

/** What came of one request. Without an `error` the backend took the batch. */
interface Answer {
  error?: Error
  rejected?: RejectedEntries
  response?: Response
  retryable?: boolean
}

/** Reads an answer that is not a success. */
const readFailure = async (
  { name, partial, retryableStatus = isRetryableStatus }: PostWithRetryInput,
  response: Response
): Promise<Answer> => {
  const { status } = response
  if (status >= 300 && status < 400) {
    await settle(response.body?.cancel())
    // The Location stays out of the error: it can hold a key in its query.
    const detail = `HTTP ${status}, a redirect, which is not followed`
    return { error: transportError(name, detail) }
  }
  // Some backends quote the request's credentials back in an error body, so
  // the body reaches an error only when debugging asks for it.
  const debugging = envString('LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS') === '1'
  const readsAll = partial && status === 400
  const { text, whole } = await readBody(
    response,
    readsAll ? SUCCESS_BODY_MAX_READ + 1 : ERROR_BODY_MAX_READ
  )
  const rejected =
    readsAll && whole ? checkedRejected(() => partial(text)) : undefined
  if (rejected) {
    return { rejected: debugging ? rejected : { count: rejected.count } }
  }
  const preview =
    debugging && (whole || !readsAll)
      ? sanitizeLogText(text.slice(0, ERROR_BODY_PREVIEW_LENGTH))
      : ''
  const retryable = retryableStatus(status)
  const retryAfterMs = retryable ? retryAfterOf(response) : undefined
  return {
    // Not enumerable, so the error a user's onError or stderr sees is
    // unchanged. The queue reads `retryAfterMs` to hold its own sends.
    error: Object.defineProperties(
      transportError(name, `HTTP ${status}${preview && ` — ${preview}`}`),
      { retryAfterMs: { value: retryAfterMs }, status: { value: status } }
    ),
    response,
    retryable: retryable && (retryAfterMs ?? 0) <= MAX_RETRY_AFTER_MS
  }
}

const postOnce = async (input: PostWithRetryInput): Promise<Answer> => {
  const { name, rejected, signal } = input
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
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
  } catch (error) {
    // The rejection and its cause can hold the full endpoint URL, query
    // string included, so neither travels with the error.
    const code = failureCode(error)
    const detail = code ? `request failed (${code})` : 'request failed'
    return { error: transportError(name, detail), retryable: true }
  }
  if (!response.ok || response.status === input.failureStatus) {
    return readFailure(input, response)
  }
  if (!rejected) {
    await settle(response.body?.cancel())
    return {}
  }
  const { text, whole } = await readBody(response, SUCCESS_BODY_MAX_READ + 1)
  return whole
    ? { rejected: checkedRejected(() => rejected(JSON.parse(text))) }
    : {}
}

export const postWithRetry = async (
  input: PostWithRetryInput,
  attempt = 0
): Promise<RejectedEntries | undefined> => {
  input.signal?.throwIfAborted()
  const { error, rejected, response, retryable } = await postOnce(input)
  if (!error) {
    return rejected
  }
  if (!retryable || attempt >= input.retries || input.signal?.aborted) {
    throw error
  }
  await input.sleep(resolveRetryDelay(response, attempt))
  return postWithRetry(input, attempt + 1)
}

/**
 * Posts `records`, and on a 413 posts each half on its own, the first half
 * first so order holds. A record too large by itself is rejected when it came
 * out of a split, so the rest still counts as delivered; on its own it fails.
 */
const postSplittingOn413 = async <T>(
  records: T[],
  post: (records: T[]) => Promise<RejectedEntries | undefined>,
  split = false
): Promise<RejectedEntries | undefined> => {
  const { length } = records
  try {
    const rejected = await post(records)
    // A part's count is bounded by the part, so a backend that over-reports
    // one half cannot claim records the other half delivered.
    return rejected && { ...rejected, count: Math.min(rejected.count, length) }
  } catch (error) {
    const { status } = asRecord(error)
    if (status !== 413 || (length === 1 && !split)) {
      throw error
    }
  }
  if (length === 1) {
    return { count: 1, detail: 'HTTP 413' }
  }
  const middle = Math.ceil(length / 2)
  const first = await postSplittingOn413(records.slice(0, middle), post, true)
  const second = await postSplittingOn413(records.slice(middle), post, true)
  return first && second
    ? {
        count: first.count + second.count,
        detail: first.detail || second.detail
      }
    : (first ?? second)
}

const textOf = ({ message, meta }: LogEntry): RecordText => {
  const fields = fieldsText(meta)
  // Through JSON as well: JavaScript callers log numbers, errors and objects.
  const [text] = JSON.parse(withoutHalves(`[${stringifyForLog(message)}]`))
  return { message: text as string, meta: fields }
}

/** An entry as the queue keeps it. */
class HeldEntry implements LogEntry {
  readonly level: LogLevel
  readonly text: RecordText
  readonly time: number

  constructor({ level, timestamp }: LogEntry, text: RecordText) {
    this.level = level
    this.text = text
    this.time = timestamp.getTime()
  }

  get message(): string {
    return this.text.message
  }

  get meta(): Record<string, unknown> {
    return JSON.parse(this.text.meta) as Record<string, unknown>
  }

  get timestamp(): Date {
    return new Date(this.time)
  }
}

export interface BatchQueue {
  close: (options?: { signal?: AbortSignal }) => Promise<void>
  flush: (options?: { signal?: AbortSignal }) => Promise<void>
  push: (entry: LogEntry) => Promise<void> | undefined
}

/** Entries taken from the buffer for one request, until it ends. */
interface Batch {
  /** Aborts its request and its retry sleep when it is given up. */
  controller: AbortController
  count: number
  /** Set once: an answer that lands after a close gave it up is not counted. */
  ended: boolean
  /** `holdsBegun` when its latest request started. */
  holdsSeen: number
  /** For each of its entries. */
  hooksBehind: HooksBehind[]
  /** How many entries had left the buffer before it. */
  start: number
}

interface WaitFailure {
  /** Of the first send it caused that failed. */
  error: unknown
  /** The hooks behind the lines that all of them lost. */
  lines: Set<HooksBehind>
}

/** A `flush()`, `close()` or `log()` that waits for all the queue held when it was called. */
interface Waiter {
  /**
   * A `flush()` or `close()` sends through a `Retry-After` hold and a spent
   * exit budget; a `log()` stops waiting at either.
   */
  explicit: boolean
  failure?: WaitFailure
  resolve: () => void
  /** It is done once this many entries have left the buffer and ended. */
  target: number
}

/** What a queue lends to the send of one batch. */
interface SendTools {
  signal: AbortSignal
  /** Waits before a retry, or until the batch is given up. */
  sleep: (ms: number) => Promise<void>
  /** To be called when a request starts without a `sleep` before it. */
  started: () => void
}

export const createQueueReporter = (
  name: string,
  onError?: (error: unknown) => void
): ((error: unknown) => boolean) => {
  const print = createPrinter(`${name} transport failed`)
  return error => {
    if (!onError) {
      return print(error)
    }
    runHook(() => onError(error))
    return true
  }
}

const entriesText = (count: number): string =>
  count === 1 ? '1 entry' : `${count} entries`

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
  /** Reports all the queue still holds as lost, for a process that exits now. */
  giveUp: () => void
  /** Reports `count` entries as lost because the process exited. */
  lose: (count: number) => void
  /** Sends what the queue holds, and gives up its requests when `signal` aborts. */
  send: (signal: AbortSignal) => Promise<void>
}

/**
 * Queues that hold entries, buffered or in flight. Their interval timer and
 * retry sleeps are unref'd, so a process whose event loop empties would
 * otherwise exit without them.
 */
const heldQueues = new Set<HeldQueue>()
/** How many entries came after `exit`, from hooks that its report ran. */
const lateEntries = new Map<HeldQueue, number>()
let exitListenersAdded = false
/** Set at `exit`, before any loss is reported: a queue takes no more entries. */
let processExited = false

/**
 * The send before exit, shared by every queue. Once `spent`, a queue starts
 * no send on its own, so nothing it starts can hold a process that is
 * exiting. The budget starts over if the process keeps running. Once `over`,
 * no round starts again.
 */
const exitBudget = {
  closesAt: 0,
  deadlineAt: 0,
  over: false,
  sends: 0,
  spent: false
}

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
    exitBudget.deadlineAt = 0
    exitBudget.sends = 0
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

const reportHeldAtExit = (): void => {
  processExited = true
  for (const queue of heldQueues) {
    queue.giveUp()
  }
  // One more pass for what the reports' own hooks logged, to any queue. The
  // counts are taken before any of its hooks run, so what they log is never
  // reported, whatever the order of the queues, and a hook cannot run forever.
  const late = [...lateEntries]
  for (const [queue, count] of late) {
    queue.lose(count)
  }
}

const holdBeforeExit = (queue: HeldQueue): void => {
  heldQueues.add(queue)
  if (exitListenersAdded || !globalThis.process?.on) {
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
  /** Delivers one batch. The array is its own to empty. */
  send: (
    entries: LogEntry[],
    tools: SendTools
  ) => Promise<RejectedEntries | ReturnType<() => void>>
}): BatchQueue => {
  const {
    flushIntervalMs,
    maxBatchSize,
    maxConcurrentRequests = 1,
    maxPendingBatches = DEFAULT_MAX_PENDING_BATCHES,
    onDropped
  } = input
  const maxWaiting = maxPendingBatches * maxBatchSize
  const maxPerRequest = input.maxEntriesPerRequest ?? maxWaiting

  let buffer: HeldEntry[] = []
  /** Batches on the wire or asleep before a retry. */
  const inFlight = new Set<Batch>()
  const waiters = new Set<Waiter>()
  const sleepers = new Set<ReturnType<typeof setTimeout>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  /** Entries that left the buffer: taken into a batch, or given up by a close. */
  let taken = 0
  /** Entries before this one have waited their interval and go out next. */
  let dueBefore = 0
  /** Dropped entries that no report has counted yet. */
  let dropped = 0
  /** The hooks behind all of them. */
  let droppedBehind = NO_HOOKS
  /**
   * No waiting entry ranks below this. Entries that leave can only raise the
   * real minimum, so it stays true without being updated for them.
   */
  let quietest = -1
  /**
   * Until then the queue starts no send on its own, as a `Retry-After` asked.
   * On the monotonic clock: the wall clock can be set back during a hold.
   */
  let heldUntil = 0
  /** How many `Retry-After` answers have set the hold so far. */
  let holdsBegun = 0
  /** Whether the last batch to end was lost. */
  let failing = false
  /** Only for the entries that a hook logged. */
  const hooksBehind = new WeakMap<LogEntry, HooksBehind>()
  const hooksOf = (entry: LogEntry): HooksBehind =>
    hooksBehind.get(entry) ?? NO_HOOKS

  const onHold = (): boolean => performance.now() < heldUntil
  const hasSlot = (): boolean => inFlight.size < maxConcurrentRequests
  /** Whether a send that no `flush()` or `close()` waits for may start. */
  const sendsOnItsOwn = (): boolean =>
    hasSlot() && !exitBudget.spent && !onHold()
  const isDue = (): boolean =>
    taken < dueBefore || buffer.length >= maxBatchSize

  const onError =
    input.onError &&
    ((error: unknown) =>
      runOutsideHook(onDropped, () => input.onError?.(error)))
  const report = createQueueReporter(input.name, onError)
  const reportDrops = createQueueReporter(input.name, onError)
  const dropReportIsDue = createThrottle()

  const notifyDropped = (
    count: number,
    reason: 'closed' | 'queue-full' | 'rejected' | 'send-failed',
    hooks?: HooksBehind
  ): void => {
    if (count > 0 && onDropped) {
      runFailureHook(onDropped, { count, reason }, hooks)
    }
  }

  const isOwn = (hooks: HooksBehind): boolean =>
    onDropped !== undefined && hooks.includes(onDropped)

  /** Counts at most `most` entries of a batch, and none that `onDropped` logged. */
  const notifyLost = (
    batch: Batch,
    reason: 'rejected' | 'send-failed',
    most = batch.count
  ): void => {
    const lines = batch.hooksBehind.filter(hooks => !isOwn(hooks))
    notifyDropped(Math.min(most, lines.length), reason, hooksBehindLines(lines))
  }

  const reportDropped = (): void => {
    if (dropped === 0) {
      return
    }
    const count = dropped
    dropped = 0
    const error = transportError(
      input.name,
      `${count} entries dropped while ${maxWaiting} were already waiting`
    )
    // Not in the scope of the batch that ended, which can hold none of them.
    if (!runBehind(droppedBehind, reportDrops, error)) {
      dropped += count
    }
  }

  const reportRejected = (batch: Batch, rejected: RejectedEntries): void => {
    const count = Math.min(rejected.count, batch.count)
    notifyLost(batch, 'rejected', count)
    report(
      transportError(
        input.name,
        `backend rejected ${count} of ${batch.count} entries${
          rejected.detail ? ` — ${rejected.detail}` : ''
        }`
      )
    )
  }

  /**
   * Whether every entry before `target` has ended. Batches can end out of
   * order, so one that started before `target` keeps it open until it ends.
   */
  const reached = (target: number): boolean =>
    taken >= target &&
    [...inFlight].every(batch => batch.ended || batch.start >= target)

  /** Whether a `flush()` or `close()` waits. */
  const isAwaited = (): boolean => [...waiters].some(waiter => waiter.explicit)

  /** A retry sleep holds the process open only while one waits. */
  const holdOpenWhileAwaited = (): void => {
    const awaited = isAwaited()
    for (const sleeper of sleepers) {
      if (awaited) {
        sleeper.ref?.()
      } else {
        sleeper.unref?.()
      }
    }
  }

  const sleep = async (ms: number, signal: AbortSignal): Promise<void> => {
    const { promise, resolve }: PromiseWithResolvers<void> =
      Promise.withResolvers()
    const sleeper = setTimeout(resolve, ms)
    const wake = (): void => {
      clearTimeout(sleeper)
      resolve()
    }
    sleepers.add(sleeper)
    holdOpenWhileAwaited()
    signal.addEventListener('abort', wake)
    await promise
    sleepers.delete(sleeper)
    signal.removeEventListener('abort', wake)
  }

  /** Makes all that waits now due. */
  const endInterval = (): void => {
    clearTimeout(timer)
    timer = undefined
    dueBefore = taken + buffer.length
  }

  const startInterval = (ms: number): void => {
    clearTimeout(timer)
    timer = setTimeout(
      () => {
        endInterval()
        pump()
      },
      Math.min(ms, MAX_TIMER_DELAY_MS)
    )
    timer.unref?.()
  }

  const runSend = async (
    batch: Batch,
    entries: LogEntry[],
    cause: Waiter | undefined
  ): Promise<void> => {
    const { signal } = batch.controller
    const started = (): void => {
      batch.holdsSeen = holdsBegun
    }
    try {
      // A close in the turn that started the send still stops it.
      await Promise.resolve()
      if (batch.ended) {
        return
      }
      const rejected = await input.send(entries, {
        signal,
        sleep: async ms => {
          await sleep(ms, signal)
          started()
        },
        started
      })
      if (batch.ended) {
        return
      }
      batch.ended = true
      failing = false
      // A request already on the wire when the hold began says nothing
      // about the backend's answer to a request sent after it.
      if (batch.holdsSeen === holdsBegun && onHold()) {
        heldUntil = 0
        endInterval()
      }
      if (rejected) {
        reportRejected(batch, rejected)
      }
    } catch (error) {
      const { retryAfterMs } = asRecord(error)
      if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {
        holdsBegun += 1
        // A shorter answer from a request that was already in flight does not
        // cut short a longer hold.
        heldUntil = Math.max(
          heldUntil,
          performance.now() + Math.min(retryAfterMs, MAX_RETRY_HOLD_MS)
        )
      }
      if (batch.ended) {
        return
      }
      batch.ended = true
      failing = true
      // Before the hook: a line it logs here can end the wait of the cause.
      const waiting = cause && waiters.has(cause) ? cause : undefined
      if (waiting) {
        waiting.failure ??= { error, lines: new Set() }
        for (const hooks of batch.hooksBehind) {
          waiting.failure.lines.add(hooks)
        }
      }
      notifyLost(batch, 'send-failed')
      if (!waiting) {
        report(error)
      }
    } finally {
      inFlight.delete(batch)
      if (exitBudget.over && signal.aborted) {
        // A request the exit deadline gave up holds the event loop until it
        // closes, so the budget may have started over on its account. Ask
        // again now that it is gone, before anything here starts a send.
        exitBudget.spent = true
        resetIfStillRunning()
      }
      pump()
      if (buffer.length === 0 && inFlight.size === 0) {
        heldQueues.delete(held)
      }
      reportDropped()
    }
  }

  const startSend = (cause: Waiter | undefined): void => {
    // A backend that is down gets one batch at a time, so that a request it
    // fails costs no more, and the other entries wait until it takes one.
    const most =
      failing && !isAwaited()
        ? Math.max(maxBatchSize, DEFAULT_MAX_BATCH_SIZE)
        : maxPerRequest
    const entries = buffer.splice(0, Math.min(most, maxPerRequest))
    const batch = {
      controller: new AbortController(),
      count: entries.length,
      ended: false,
      holdsSeen: holdsBegun,
      hooksBehind: entries.map(hooksOf),
      start: taken
    }
    taken += entries.length
    inFlight.add(batch)
    // Not in the scope of the line that started it, which can be another's.
    runBehind(
      hooksBehindLines(batch.hooksBehind),
      runSend,
      batch,
      entries,
      cause
    )
  }

  const nextWaiter = (): Waiter | undefined =>
    [...waiters].find(waiter => taken < waiter.target)

  /**
   * Runs after every change: ends the waits that are over and starts every
   * send that can start. `starter` is the caller whose wait begins now: it gets
   * the failure of a send that would have started without it too.
   */
  const pump = (starter?: Waiter): void => {
    const heldBack = exitBudget.spent || onHold()
    for (const waiter of waiters) {
      if (reached(waiter.target) || (heldBack && !waiter.explicit)) {
        waiters.delete(waiter)
        waiter.resolve()
      }
    }
    while (buffer.length > 0 && hasSlot()) {
      const startsItself = isDue() && !heldBack
      const cause = startsItself ? starter : nextWaiter()
      if (!(startsItself || cause)) {
        break
      }
      startSend(cause)
    }
    if (buffer.length === 0) {
      clearTimeout(timer)
      timer = undefined
    } else if (heldBack && isDue() && hasSlot()) {
      // After the hold, or once the exit budget is spent after the usual
      // interval, which ends only if the process keeps running.
      startInterval(
        exitBudget.spent
          ? flushIntervalMs
          : Math.ceil(heldUntil - performance.now())
      )
    }
    holdOpenWhileAwaited()
  }

  /**
   * Waits until every entry held now has ended, and returns the failure of the
   * sends it caused. When `signal` aborts first it stops waiting, after
   * `giveUp`.
   */
  const settleHeld = async (
    explicit: boolean,
    signal?: AbortSignal,
    giveUp?: () => void
  ): Promise<Waiter['failure']> => {
    const { promise, resolve }: PromiseWithResolvers<void> =
      Promise.withResolvers()
    const waiter: Waiter = { explicit, resolve, target: taken + buffer.length }
    // Gives up in the turn the deadline passes, before a response that
    // lands in that turn can end the batch.
    const stop = (): void => {
      giveUp?.()
      waiters.delete(waiter)
      resolve()
      pump()
    }
    waiters.add(waiter)
    pump(waiter)
    if (signal?.aborted) {
      stop()
    }
    signal?.addEventListener('abort', stop)
    await promise
    signal?.removeEventListener('abort', stop)
    return waiter.failure
  }

  /**
   * Ends the batches in flight and aborts their requests and sleeps, and with
   * `all` drops what is buffered too. Returns the hooks behind each entry it
   * lost.
   */
  const release = (all: boolean): HooksBehind[] => {
    const lost: HooksBehind[][] = []
    if (all) {
      lost.push(buffer.map(hooksOf))
      taken += buffer.length
      buffer = []
      heldQueues.delete(held)
    }
    for (const batch of inFlight) {
      if (!batch.ended) {
        lost.push(batch.hooksBehind)
      }
      batch.ended = true
      batch.controller.abort()
    }
    return lost.flat()
  }

  /** Settles all that is held now for a caller, who gets the failure. */
  const settleFor = async (
    explicit: boolean,
    signal?: AbortSignal
  ): Promise<void> => {
    const failure = await settleHeld(explicit, signal)
    if (failure) {
      tellLosses(failure.error, failure.lines)
      throw failure.error
    }
  }

  const close = async (options?: { signal?: AbortSignal }): Promise<void> => {
    closed = true
    let lost: HooksBehind[] = []
    const giveUp = (): void => {
      lost = release(true)
      notifyDropped(lost.length, 'closed')
    }
    const failure = await settleHeld(true, options?.signal, giveUp)
    if (failure) {
      tellLosses(failure.error, failure.lines)
    }
    if (lost.length > 0) {
      const error = transportError(
        input.name,
        `close gave up on ${lost.length} entries at its deadline`
      )
      tellLosses(error, lost)
      throw error
    }
    if (failure) {
      throw failure.error
    }
  }

  const held: HeldQueue = {
    giveUp: () => held.lose(release(true).length),
    lose: count => {
      if (count > 0) {
        notifyDropped(count, 'send-failed')
        report(
          transportError(
            input.name,
            `could not send ${entriesText(count)} before the process exited`
          )
        )
      }
    },
    // At the deadline it gives up only the requests in flight: the process may
    // keep running, and what is still buffered goes out on the interval timer.
    send: async signal => {
      let lost = 0
      const failure = await settleHeld(true, signal, () => {
        lost = release(false).length
        notifyDropped(lost, 'send-failed')
      })
      if (lost > 0) {
        report(
          transportError(
            input.name,
            `gave up on ${entriesText(lost)} in flight when the process was about to exit`
          )
        )
      } else if (failure) {
        report(failure.error)
      }
    }
  }

  const isFull = (): boolean => buffer.length >= maxWaiting && !sendsOnItsOwn()

  /** Where the oldest of the quietest waiting entries is, when `level` outranks it. */
  const findQuieter = (level: LogLevel): number | undefined => {
    if (levelRank(level) <= quietest) {
      return
    }
    const index = buffer.findIndex(
      waiting => levelRank(waiting.level) === quietest
    )
    if (index !== -1) {
      return index
    }
    quietest += 1
    return findQuieter(level)
  }

  const countDropped = (hooks: HooksBehind): void => {
    if (dropped === 0) {
      droppedBehind = hooks
    } else if (hooks !== droppedBehind) {
      droppedBehind = hooksBehindLines([droppedBehind, hooks])
    }
    dropped += 1
    if (isOwn(hooks)) {
      return
    }
    notifyDropped(1, 'queue-full')
    // With nothing in flight no send ends to report this, during a
    // `Retry-After` wait or once the exit budget is spent.
    if (inFlight.size === 0 && dropReportIsDue()) {
      reportDropped()
    }
  }

  /** Whether an entry gets a place; one that does not is counted here. */
  const admits = (level: LogLevel): boolean => {
    if (closed) {
      if (!isLoggedBy(onDropped)) {
        notifyDropped(1, 'closed')
      }
      return false
    }
    if (processExited) {
      lateEntries.set(held, (lateEntries.get(held) ?? 0) + 1)
      return false
    }
    if (isFull()) {
      const hooks = hooksBehindLine()
      if (isOwn(hooks) || findQuieter(level) === undefined) {
        countDropped(hooks)
        return false
      }
    }
    return true
  }

  const push = (entry: LogEntry): Promise<void> | undefined => {
    if (!admits(entry.level)) {
      return
    }
    // Written only for an entry that has a place: during an outage most have
    // none, and this is the expensive part of logging. It runs the caller's
    // getters and `toJSON`, which can throw or log here themselves, so nothing
    // is evicted before it and the place is checked again after.
    const text = writeOnce(entry, textOf)
    if (!admits(entry.level)) {
      return
    }
    const index = isFull() ? findQuieter(entry.level) : undefined
    const [evicted] = index === undefined ? [] : buffer.splice(index, 1)
    quietest = Math.min(quietest, levelRank(entry.level))
    const waiting = new HeldEntry(entry, text)
    buffer.push(waiting)
    const hooks = hooksBehindLine()
    if (hooks.length > 0) {
      hooksBehind.set(waiting, hooks)
    }
    if (evicted) {
      countDropped(hooksOf(evicted))
    }
    holdBeforeExit(held)
    if (buffer.length >= maxBatchSize && sendsOnItsOwn()) {
      const sent = settleFor(false)
      // A transport may return nothing, so one that wraps this adapter can drop
      // the promise by mistake. `onDropped` has counted the batch by then.
      catchRejection(sent)
      return sent
    }
    if (!timer) {
      startInterval(flushIntervalMs)
    }
    if (buffer.length === maxBatchSize) {
      pump()
    }
  }

  return { close, flush: options => settleFor(true, options?.signal), push }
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

const isSendableHeader = (name: string, value: string): boolean => {
  try {
    return Boolean(new Headers([[name, value]]))
  } catch {
    return false
  }
}

/** A JavaScript caller can give what `fetch` also takes, or nothing. */
export const headerPairs = (
  headers: Record<string, string>
): [string, string][] => {
  const given = headers ?? {}
  if (!(Symbol.iterator in given)) {
    return Object.entries(given)
  }
  const pairs = [...(given as unknown as Headers)]
  try {
    // Joins the values of a name that comes twice.
    return [...new Headers(pairs)]
  } catch {
    return pairs
  }
}

/**
 * The headers of every request. Node's `fetch` rejects a URL that carries
 * credentials, so they travel as Basic auth unless the adapter set its own.
 */
const requestHeaders = (
  { headers: given, name: adapter }: Omit<HttpTransportInput, 'body'>,
  { password, username }: URL,
  gzipped: boolean
): Record<string, string> => {
  const headers = new Map(headerPairs(given))
  const find = (wanted: string): string | undefined =>
    [...headers.keys()].find(name => name.toLowerCase() === wanted)
  if ((username || password) && find('authorization') === undefined) {
    const credentials = `${decodeOrKeep(username)}:${decodeOrKeep(password)}`
    const encoded = Buffer.from(credentials).toString('base64')
    headers.set('authorization', `Basic ${encoded}`)
  }
  if (gzipped) {
    headers.delete(find('content-encoding') ?? '')
    headers.set('Content-Encoding', 'gzip')
  }
  // Headers never change after creation, so a header fetch refuses would fail
  // every batch as `request failed (TypeError)`. The platform's own check is
  // used so the rule is exactly what fetch applies; its message is dropped
  // because it may quote the value.
  for (const [name, value] of headers) {
    if (!isSendableHeader(name, value)) {
      throw transportError(
        adapter,
        isSendableHeader(name, '')
          ? `header '${name}' has a value that is not valid in an HTTP header (a line break, a NUL or a character above U+00FF)`
          : `header name '${name}' is not a valid HTTP header name`
      )
    }
  }
  return Object.fromEntries(headers)
}

/** Each number an adapter takes: its default, its range and how an error names that. */
const NUMBER_OPTIONS = {
  flushIntervalMs: [
    2000,
    0,
    MAX_TIMER_DELAY_MS,
    `a number of milliseconds from 0 to ${MAX_TIMER_DELAY_MS}`
  ],
  maxBatchSize: [DEFAULT_MAX_BATCH_SIZE, 1, Infinity, 'a positive integer'],
  maxConcurrentRequests: [1, 1, 16, 'an integer from 1 to 16'],
  maxEntriesPerRequest: [500, 1, Infinity, 'a positive integer'],
  maxPendingBatches: [
    DEFAULT_MAX_PENDING_BATCHES,
    1,
    Infinity,
    'a positive integer'
  ],
  retries: [2, 0, Infinity, 'an integer at or above 0'],
  // AbortSignal.timeout rejects fractions, and 0 would abort every request.
  timeout: [
    5000,
    1,
    MAX_TIMER_DELAY_MS,
    `a whole number of milliseconds from 1 to ${MAX_TIMER_DELAY_MS}`
  ]
} as const

type NumberOption = keyof typeof NUMBER_OPTIONS

const checkOptions = (
  adapter: string,
  options: BatchTransportOptions
): Record<NumberOption, number> => {
  const { minLevel } = options
  if (minLevel !== undefined && !LOG_LEVELS.includes(minLevel)) {
    throw transportError(
      adapter,
      `minLevel must be one of ${LOG_LEVELS.join(', ')}, got ${String(minLevel)}`
    )
  }
  const names = Object.keys(NUMBER_OPTIONS) as NumberOption[]
  return Object.fromEntries(
    names.map(name => {
      const [fallback, min, max, range] = NUMBER_OPTIONS[name]
      const value = options[name] ?? fallback
      const isWhole = name === 'flushIntervalMs' || Number.isInteger(value)
      if (!(isWhole && value >= min && value <= max)) {
        throw transportError(adapter, `${name} must be ${range}, got ${value}`)
      }
      return [name, Number(value)]
    })
  ) as Record<NumberOption, number>
}

/** Reads each entry once and empties `entries`, so only what is read stays in memory. */
const readEntries = <T>(
  entries: LogEntry[],
  read: (entry: LogEntry) => T
): T[] =>
  entries
    .splice(0)
    .map(({ level, message, meta, timestamp }) =>
      read({ level, message, meta, timestamp })
    )

interface Backend extends BackendAnswers {
  /** Gzips each request body and sends `Content-Encoding: gzip`. */
  compression?: 'gzip' | 'none'
}

/**
 * The transport behind every adapter. `read` turns an entry into what the
 * body needs, once per entry; `write` makes a body of a batch, or of a part
 * of one after a 413.
 */
const createTransport = <T>(
  input: Backend & Omit<HttpTransportInput, 'body'>,
  read: (entry: LogEntry) => T,
  write: (records: T[]) => string
): AdapterTransport => {
  const { name, options } = input
  const url = new URL(resolveEndpoint(name, input.url))
  const gzipped = input.compression === 'gzip'
  const headers = requestHeaders(input, url, gzipped)
  url.username = ''
  url.password = ''
  const { retries, timeout, ...batching } = checkOptions(name, options)

  const queue = createBatchQueue({
    ...batching,
    name,
    onDropped: options.onDropped,
    onError: options.onError,
    send: (entries, { signal, sleep, started }) => {
      const records = readEntries(entries, read)
      return postSplittingOn413(records, async part => {
        const body = write(part)
        started()
        return postWithRetry({
          body: gzipped ? await gzip(body) : body,
          failureStatus: input.failureStatus,
          headers,
          name,
          partial: input.partial,
          rejected: input.rejected,
          retries,
          retryableStatus: input.retryableStatus,
          signal,
          sleep,
          timeout,
          url: url.toString()
        })
      })
    }
  })

  return {
    close: queue.close,
    flush: queue.flush,
    log: onlyReads((level, message, meta, details) =>
      queue.push({
        level,
        message,
        meta: meta ?? {},
        timestamp: entryTime(details?.time)
      })
    ),
    minLevel: options.minLevel
  }
}

/** One entry as its backend takes it. */
export interface EncodedRecord {
  /** Records of one group stand together in the body; `write` puts them so. */
  group?: string
  text: string
}

/**
 * Makes each record's text a part of `body`, so that a request holds its
 * records once and not twice.
 */
const shareBody = (records: EncodedRecord[], body: string): void => {
  const ends = new Map<string | undefined, number>()
  for (const record of records) {
    const start = body.indexOf(record.text, ends.get(record.group))
    const end = start + record.text.length
    ends.set(record.group, end)
    record.text = body.slice(start, end)
  }
}

/** `createHttpTransport` for a built-in adapter, which encodes entry by entry. */
export const createAdapterTransport = ({
  encode,
  write,
  ...input
}: Backend &
  Omit<HttpTransportInput, 'body'> & {
    encode: (entry: LogEntry) => EncodedRecord
    write: (records: EncodedRecord[]) => string
  }): AdapterTransport =>
  createTransport(input, encode, records => {
    const body = write(records)
    shareBody(records, body)
    return body
  })

/** The records' texts as the items of a JSON array. */
export const jsonItems = (records: EncodedRecord[]): string =>
  records.map(record => record.text).join(',')

/**
 * Whether `fetch` sends the content of a body. The types ask for a string, but
 * JavaScript can return anything. `fetch` sends the rest as an empty body or as
 * text such as `[object Object]`, and a vendor that answers 200 hides the loss.
 */
const isSendable = (body: unknown): boolean =>
  typeof body === 'string' ||
  ArrayBuffer.isView(body) ||
  [ArrayBuffer, Blob, FormData, ReadableStream, URLSearchParams].some(
    type => body instanceof type
  )

/**
 * Builds a transport that POSTs batches of log entries to `url`, with the same
 * batching, retry with backoff, bounded queue, `onDropped`, `flush` and
 * `close` that the built-in adapters have. Invalid options or an invalid URL
 * throw when the transport is created.
 */
export const createHttpTransport = (
  input: HttpTransportInput
): AdapterTransport => {
  const { body, ...options } = input
  return createTransport(
    options,
    entry => entry,
    entries => {
      // A copy of the list, so that a body which empties it loses nothing.
      const text: unknown = body([...entries])
      catchRejection(text)
      if (!isSendable(text)) {
        const got = isThenable(text) ? 'promise' : describeType(text)
        throw transportError(
          input.name,
          `body must return a string, got ${got}`
        )
      }
      return text as string
    }
  )
}

export type FlatValue = boolean | number | string

const isFlat = (value: unknown): value is FlatValue =>
  typeof value === 'string' ||
  typeof value === 'number' ||
  typeof value === 'boolean'

/** `value` as fields named by their dotted path, added to `fields`. */
const flattenInto = (
  fields: [string, FlatValue][],
  value: unknown,
  path: string,
  depth: number
): void => {
  if (value === null) {
    return
  }
  if (isRecord(value) && depth < FLATTEN_MAX_DEPTH) {
    const children = Object.entries(value)
    for (const [key, child] of children) {
      flattenInto(fields, child, path ? `${path}.${key}` : key, depth + 1)
    }
    if (children.length > 0 || depth === 0) {
      return
    }
  }
  const flat = isFlat(value) ? value : stringifyForLog(value)
  if (flat !== '' || value === '') {
    fields.push([path, flat])
  }
}

export const flattenMeta = (
  meta: Record<string, unknown>
): Record<string, FlatValue> => {
  const fields: [string, FlatValue][] = []
  flattenInto(fields, meta, '', 0)
  // fromEntries defines own properties, so an own `__proto__` key stays a key.
  return Object.fromEntries(fields)
}

export const getPath = (
  meta: Record<string, unknown>,
  path: string
): unknown => {
  let current: unknown = meta
  for (const segment of path.split('.')) {
    if (!isRecord(current)) {
      return
    }
    current = current[segment]
  }
  return current
}

/** The text at `path`, when it holds any. */
export const stringAt = (
  meta: Record<string, unknown>,
  path: string
): string | undefined => {
  const value = getPath(meta, path)
  return typeof value === 'string' && value !== '' ? value : undefined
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
    // In a URL object the mask is percent-encoded.
    ![REDACTED_TEXT, encodeURIComponent(REDACTED_TEXT)].some(mask =>
      value.includes(mask)
    )
  ) {
    return value
  }
  if (typeof value === 'number') {
    return String(value)
  }
}

/** The status an error record is judged by: the response's, else the error's own. */
export const errorStatus = ({
  error,
  status
}: Record<string, unknown>): number | undefined => {
  const own = typeof status === 'number' ? status : asRecord(error).status
  return typeof own === 'number' ? own : undefined
}

/**
 * A one-line text for an entry: its message, or `METHOD /path` for an access
 * line, which has no message. Falls back to the level when neither exists.
 */
export const defaultBody = (entry: LogEntry): string => {
  const { level, message, meta } = entry
  if (message) {
    return message
  }
  const method = stringAt(meta, 'request.method') ?? ''
  const url = stringAt(meta, 'request.url') ?? ''
  const path = jobPathOfRecord(method, url) ?? tryParseUrl(url)?.pathname ?? url
  return `${method} ${path}`.trim() || level
}
