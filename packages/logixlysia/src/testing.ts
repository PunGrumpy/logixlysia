import { snapshotMeta } from './adapters/shared'
import type { LogDetails, LogLevel, Transport } from './interfaces'
import { entryTime } from './utils/entry-time'
import { isRecord } from './utils/is-record'
import { jobPathOfRecord } from './utils/synthetic-request'

const DEFAULT_MAX_RECORDS = 1000
const DEFAULT_WAIT_TIMEOUT_MS = 1000
const MAX_TIMER_DELAY_MS = 2_147_483_647
/** Records named in a `waitFor` timeout message, newest last. */
const MAX_LISTED_RECORDS = 10
const PLACEHOLDER_ORIGIN = 'http://localhost'

/** The serialized error on a record; an `HttpError` keeps its `code`, `why`, `fix` and `link`. */
export interface MemoryRecordError {
  [key: string]: unknown
  cause?: unknown
  code?: string
  fix?: string
  /** Diagnostics from an `HttpError`'s `internal`. */
  internal?: unknown
  link?: string
  message: string
  name?: string
  stack?: string
  status?: number
  why?: string
}

/** One record a {@link MemoryTransport} captured, as plain data taken when it was logged. */
export interface MemoryRecord {
  /** The request context merged into the record, with redaction already applied. */
  context: Record<string, unknown>
  /** Milliseconds since the request started. */
  durationMs: number | undefined
  /** Present on a record logged for an error. */
  error: MemoryRecordError | undefined
  level: LogLevel
  /** Empty for an access line. */
  message: string
  /** Everything the transport received, for fields this record does not name. */
  meta: Record<string, unknown>
  /** The HTTP method of the request that produced the record. */
  method: string | undefined
  /** The request's pathname, without the query string. */
  path: string | undefined
  /** `context.requestId`, when the `requestId` option is on. */
  requestId: string | undefined
  /** The route pattern Elysia matched, such as `/users/:id`. Absent when no route matched. */
  route: string | undefined
  /** Absent on a line a handler logs before the response exists. */
  status: number | undefined
  /** When the record was logged, or when the transport received it if the caller did not say. */
  timestamp: Date
}

export interface MemoryTransportOptions {
  /**
   * How many records are kept. Past it, the oldest record is dropped.
   * @default 1000
   */
  maxRecords?: number
}

export interface WaitForOptions {
  /**
   * How long to wait, in milliseconds, before rejecting.
   * @default 1000
   */
  timeoutMs?: number
}

/** A {@link Transport} that keeps what it receives, for assertions in a test. */
export interface MemoryTransport extends Transport {
  /** Forgets every record. A pending `waitFor` keeps waiting for a new one. */
  clear: () => void
  /** The first record `predicate` accepts, oldest first. */
  find: (
    predicate: (record: MemoryRecord) => boolean
  ) => MemoryRecord | undefined
  /** Every record `predicate` accepts, oldest first. */
  filter: (predicate: (record: MemoryRecord) => boolean) => MemoryRecord[]
  /** The newest record. */
  last: () => MemoryRecord | undefined
  /** A copy of the kept records, oldest first. */
  readonly records: readonly MemoryRecord[]
  /**
   * Resolves with the first record `predicate` accepts, one already kept or
   * one that arrives. Rejects after `timeoutMs`, naming the records the transport holds.
   */
  waitFor: (
    predicate: (record: MemoryRecord) => boolean,
    options?: WaitForOptions
  ) => Promise<MemoryRecord>
}

// Not with `URL.canParse()`: once it is hot, Node 22 refuses a host like `münchen.de`.
const pathnameOf = (url: string): string => {
  try {
    return new URL(url, PLACEHOLDER_ORIGIN).pathname
  } catch {
    return url
  }
}

const toRecordError = (error: unknown): MemoryRecordError | undefined => {
  if (typeof error === 'string') {
    return { message: error }
  }
  if (!isRecord(error)) {
    return
  }
  const { message } = error
  return {
    ...error,
    message:
      typeof message === 'string' ? message : (JSON.stringify(message) ?? '')
  }
}

const toMemoryRecord = (
  level: LogLevel,
  message: string,
  rawMeta: Record<string, unknown> | undefined,
  details: LogDetails | undefined
): MemoryRecord => {
  const meta = snapshotMeta(rawMeta ?? {})
  const { context, durationMs, error, request, status } = meta
  const plainContext = isRecord(context) ? context : {}
  const { requestId } = plainContext
  const { method, route, url } = isRecord(request) ? request : {}

  return {
    context: plainContext,
    durationMs: typeof durationMs === 'number' ? durationMs : undefined,
    error: toRecordError(error),
    level,
    message,
    meta,
    method: typeof method === 'string' ? method : undefined,
    path:
      typeof url === 'string'
        ? (jobPathOfRecord(method, url) ?? pathnameOf(url))
        : undefined,
    requestId: typeof requestId === 'string' ? requestId : undefined,
    route: typeof route === 'string' ? route : undefined,
    status: typeof status === 'number' ? status : undefined,
    timestamp: entryTime(details?.time)
  }
}

const describeRecord = (record: MemoryRecord): string => {
  const request = ` ${record.method ?? ''} ${record.path ?? ''}`.trimEnd()
  const status = record.status === undefined ? '' : ` ${record.status}`
  const text = record.message ? ` ${JSON.stringify(record.message)}` : ''
  return `${record.level}${request}${status}${text}`
}

const describeSeen = (records: readonly MemoryRecord[]): string => {
  if (records.length === 0) {
    return 'no records were logged'
  }
  const shown = records.slice(-MAX_LISTED_RECORDS)
  const count = `${records.length} record${records.length === 1 ? '' : 's'} seen`
  const cut =
    shown.length < records.length ? ` (last ${shown.length} shown)` : ''
  const lines = shown.map(record => `  ${describeRecord(record)}`)
  return [`${count}${cut}:`, ...lines].join('\n')
}

/**
 * Builds a transport that keeps the last `maxRecords` records in memory as
 * plain data, so a test can assert on what a route logged. Records are copied
 * when logged and carry the redaction that `autoRedact` applied.
 *
 * Pass it with `useTransportsOnly: true` to keep the console quiet.
 */
export const createMemoryTransport = (
  options: MemoryTransportOptions = {}
): MemoryTransport => {
  const maxRecords = options.maxRecords ?? DEFAULT_MAX_RECORDS
  if (!Number.isInteger(maxRecords) || maxRecords < 1) {
    throw new Error(
      `[logixlysia] createMemoryTransport: maxRecords must be a positive integer, got ${maxRecords}`
    )
  }
  // Once full, the slots are written in a circle, so a record costs the same
  // however many are kept.
  let slots: MemoryRecord[] = []
  let next = 0
  const waiters = new Set<(record: MemoryRecord) => void>()

  const readKept = (): MemoryRecord[] => [
    ...slots.slice(next),
    ...slots.slice(0, next)
  ]

  return {
    clear: () => {
      slots = []
      next = 0
    },
    filter: predicate => readKept().filter(predicate),
    find: predicate => readKept().find(predicate),
    last: () => slots.at(next - 1),
    log: (level, message, meta, details) => {
      const record = toMemoryRecord(level, message, meta, details)
      slots[next] = record
      next = (next + 1) % maxRecords
      for (const offer of waiters) {
        offer(record)
      }
    },
    get records() {
      return readKept()
    },
    waitFor: (predicate, waitOptions) => {
      const timeoutMs = waitOptions?.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS
      if (
        Number.isNaN(timeoutMs) ||
        timeoutMs < 0 ||
        timeoutMs > MAX_TIMER_DELAY_MS
      ) {
        return Promise.reject(
          new Error(
            `[logixlysia] memory transport: timeoutMs must be from 0 to ${MAX_TIMER_DELAY_MS}, got ${timeoutMs}`
          )
        )
      }
      const { promise, reject, resolve }: PromiseWithResolvers<MemoryRecord> =
        Promise.withResolvers()
      try {
        const kept = readKept().find(predicate)
        if (kept) {
          resolve(kept)
          return promise
        }
      } catch (error) {
        reject(error)
        return promise
      }
      const offer = (record: MemoryRecord): void => {
        try {
          if (!predicate(record)) {
            return
          }
          resolve(record)
        } catch (error) {
          reject(error)
        }
        clearTimeout(timer)
        waiters.delete(offer)
      }
      const timer = setTimeout(() => {
        waiters.delete(offer)
        reject(
          new Error(
            `[logixlysia] memory transport: no record matched within ${timeoutMs}ms; ${describeSeen(readKept())}`
          )
        )
      }, timeoutMs)
      waiters.add(offer)
      return promise
    }
  }
}
