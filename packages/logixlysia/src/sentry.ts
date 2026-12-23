import {
  createAdapterTransport,
  defaultBody,
  envString,
  errorStatus,
  flattenMeta,
  getPath,
  idValue,
  isPlainObject,
  jsonItems,
  transportError,
  tryParseUrl,
  USER_ID_PATH
} from './adapters/shared'
import type {
  AdapterTransport,
  BatchTransportOptions,
  EncodedRecord,
  FlatValue,
  LogEntry
} from './adapters/shared'
import { traceIds } from './adapters/trace-ids'
import type { LogLevel } from './interfaces'
import { onlyReads } from './utils/shared-text'

const MILLIS_PER_SECOND = 1000
const TRACE_ID_BYTES = 16
const SPAN_ID_BYTES = 8
const SERVER_ERROR_MIN = 500
// V8 and Bun print `at fn (file:line:col)`, or `at file:line:col` without a
// name; V8 puts `async ` before both. In `at async (file:line:col)` the function
// itself is called `async`, and only a line that ends in `)` has a name, so a
// path such as `/my (old) app/server.js` is not split.
const STACK_FRAME =
  /^\s*at (?:async (?!\())?(?:(?=.*\)$)(?<name>.+?) \()?(?<file>.+?):(?<line>\d+):(?<column>\d+)\)?$/u
// Sentry's own JavaScript SDK reads at most 1024 characters of a line and
// 50 frames. A longer line is never a frame, and the expression above takes
// time quadratic in the length of a line it does not match.
const MAX_STACK_LINE_LENGTH = 1024
const MAX_STACK_FRAMES = 50

export interface SentryTransportOptions extends BatchTransportOptions {
  /**
   * Sentry DSN (`https://<public-key>@<host>/<project-id>`).
   * Falls back to the `SENTRY_DSN` environment variable.
   */
  dsn?: string
  /**
   * Value of the `sentry.environment` attribute.
   * Falls back to `SENTRY_ENVIRONMENT`.
   */
  environment?: string
  /**
   * Value of the `sentry.release` attribute.
   * Falls back to `SENTRY_RELEASE`.
   */
  release?: string
  /**
   * Extra searchable attributes added to every log. The `environment` and
   * `release` options win over a `sentry.environment` or `sentry.release`
   * tag.
   */
  tags?: Record<string, string>
  /**
   * Also send each server error as a Sentry error event, so it opens an
   * Issue with its stack trace. An event is sent for an `ERROR` record with
   * an `error` field and a status of 500 or more, or no numeric status.
   * A numeric response `status` takes precedence over `error.status`.
   * @default false
   */
  issues?: boolean
}

const SENTRY_LEVEL: Record<LogLevel, string> = {
  DEBUG: 'debug',
  ERROR: 'error',
  INFO: 'info',
  WARNING: 'warn'
}

interface SentryAttribute {
  type: 'boolean' | 'double' | 'integer' | 'string'
  value: boolean | number | string
}

const toSentryAttribute = (value: FlatValue): SentryAttribute => {
  if (typeof value === 'boolean') {
    return { type: 'boolean', value }
  }
  if (typeof value === 'number') {
    return Number.isSafeInteger(value)
      ? { type: 'integer', value }
      : { type: 'double', value }
  }
  return { type: 'string', value }
}

const randomHex = (byteCount: number): string => {
  const bytes = new Uint8Array(byteCount)
  crypto.getRandomValues(bytes)
  let hex = ''
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0')
  }
  return hex
}

interface SentryFrame {
  colno: number
  filename: string
  function?: string
  in_app: boolean
  lineno: number
}

/** The innermost 50 frames, oldest first, as Sentry wants them. Lines that are not frames, or are too long to be, are skipped. */
const parseStack = (stack: string): SentryFrame[] => {
  const frames: SentryFrame[] = []
  for (const line of stack.split('\n')) {
    if (line.length > MAX_STACK_LINE_LENGTH) {
      continue
    }
    const match = STACK_FRAME.exec(line)
    if (!match) {
      continue
    }
    const {
      column,
      file: filename = '',
      line: lineno,
      name
    } = match.groups ?? {}
    frames.push({
      colno: Number(column),
      filename,
      ...(name && { function: name }),
      in_app: !(
        filename === 'native' ||
        filename.startsWith('node:') ||
        filename.includes('/node_modules/')
      ),
      lineno: Number(lineno)
    })
    if (frames.length === MAX_STACK_FRAMES) {
      break
    }
  }
  return frames.toReversed()
}

const opensIssue = (
  level: LogLevel,
  meta: Record<string, unknown> = {}
): boolean => {
  if (level !== 'ERROR' || !isPlainObject(meta.error)) {
    return false
  }
  const status = errorStatus(meta)
  return status === undefined || status >= SERVER_ERROR_MIN
}

// Settles only once every queue has, so a failed event send cannot end a
// flush while the logs batch is still on the wire.
const waitAll = async (work: (Promise<void> | void)[]): Promise<void> => {
  const results = await Promise.allSettled(work)
  const failed = results.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  )
  if (failed) {
    throw failed.reason
  }
}

const stringAt = (
  meta: Record<string, unknown>,
  path: string
): string | undefined => {
  const value = getPath(meta, path)
  return typeof value === 'string' && value !== '' ? value : undefined
}

// The server caught the error and answered with a 5xx, so it was handled.
const HANDLED_MECHANISM = { handled: true, type: 'generic' } as const

const PLACEHOLDER_BASE = 'http://placeholder.invalid'

// Only a parsed URL yields a path; cutting the raw string could leak a
// fragment, a host or credentials into the transaction.
const pathnameOf = (url: string): string | undefined =>
  URL.canParse(url, PLACEHOLDER_BASE)
    ? new URL(url, PLACEHOLDER_BASE).pathname
    : undefined

const transactionOf = (
  method: string | undefined,
  route: string | undefined,
  url: string | undefined
): string | undefined => {
  const path = route ?? (url && pathnameOf(url))
  return method && path ? `${method} ${path}` : undefined
}

interface ParsedDsn {
  envelopeUrl: string
  publicKey: string
}

const describeDsnProblem = (
  url: URL | undefined,
  projectId: string | undefined
): string => {
  if (!url) {
    return 'could not be parsed as a URL'
  }
  if (!url.username) {
    return 'missing public key'
  }
  if (!projectId) {
    return 'missing project id'
  }
  return 'is invalid'
}

const parseDsn = (dsn: string): ParsedDsn => {
  const url = tryParseUrl(dsn)
  const segments = url?.pathname.split('/').filter(Boolean) ?? []
  const projectId = segments.at(-1)
  if (!(url?.username && projectId)) {
    throw transportError(
      'Sentry',
      `invalid DSN (expected https://<public-key>@<host>/<project-id>; ${describeDsnProblem(url, projectId)})`
    )
  }
  const pathPrefix = segments.slice(0, -1).join('/')
  return {
    envelopeUrl: `${url.protocol}//${url.host}${
      pathPrefix ? `/${pathPrefix}` : ''
    }/api/${projectId}/envelope/`,
    publicKey: url.username
  }
}

/**
 * Creates a transport that ships logs to Sentry's structured logs
 * (Explore > Logs) via the envelope endpoint. Every meta field becomes a
 * typed, searchable attribute; `trace_id` from the request context (as set by
 * `logixlysia/otel`) links logs to traces.
 *
 * @throws {Error} When no DSN is configured or the DSN is malformed.
 */
export const createSentryTransport = (
  options: SentryTransportOptions = {}
): AdapterTransport => {
  const dsn = options.dsn ?? envString('SENTRY_DSN')
  if (!dsn) {
    throw transportError(
      'Sentry',
      'missing DSN. Set SENTRY_DSN or pass dsn to createSentryTransport()'
    )
  }
  const { envelopeUrl, publicKey } = parseDsn(dsn)
  const environment = options.environment ?? envString('SENTRY_ENVIRONMENT')
  const release = options.release ?? envString('SENTRY_RELEASE')

  const staticAttributes: Record<string, SentryAttribute> = {}
  for (const [key, value] of Object.entries(options.tags ?? {})) {
    staticAttributes[key] = toSentryAttribute(value)
  }
  const namedAttributes: Record<string, SentryAttribute> = {}
  if (environment) {
    namedAttributes['sentry.environment'] = toSentryAttribute(environment)
  }
  if (release) {
    namedAttributes['sentry.release'] = toSentryAttribute(release)
  }

  const eventEnvironment = environment ?? options.tags?.['sentry.environment']
  const eventRelease = release ?? options.tags?.['sentry.release']

  const eventEnvelope = (entry: LogEntry): string => {
    const eventId = crypto.randomUUID().replaceAll('-', '')
    const stack = stringAt(entry.meta, 'error.stack')
    const frames = stack ? parseStack(stack) : []
    const method = stringAt(entry.meta, 'request.method')
    const url = stringAt(entry.meta, 'request.url')
    const transaction = transactionOf(
      method,
      stringAt(entry.meta, 'request.route'),
      url
    )
    const { spanId, traceId } = traceIds(entry.meta)
    const userId = idValue(getPath(entry.meta, USER_ID_PATH))
    const event = {
      event_id: eventId,
      exception: {
        values: [
          {
            mechanism: HANDLED_MECHANISM,
            type: stringAt(entry.meta, 'error.name') ?? 'Error',
            value: stringAt(entry.meta, 'error.message') ?? defaultBody(entry),
            ...(frames.length > 0 && { stacktrace: { frames } })
          }
        ]
      },
      extra: flattenMeta(entry.meta),
      level: 'error',
      logger: 'logixlysia',
      message: { formatted: defaultBody(entry) },
      platform: 'node',
      timestamp: entry.timestamp.getTime() / MILLIS_PER_SECOND,
      ...(eventEnvironment && { environment: eventEnvironment }),
      ...(eventRelease && { release: eventRelease }),
      ...(options.tags && { tags: options.tags }),
      ...((method || url) && { request: { method, url } }),
      ...(transaction && { transaction }),
      ...(userId !== undefined && { user: { id: userId } }),
      ...(traceId && {
        contexts: {
          trace: {
            span_id: spanId ?? randomHex(SPAN_ID_BYTES),
            trace_id: traceId
          }
        }
      })
    }
    return [
      JSON.stringify({
        dsn,
        event_id: eventId,
        sent_at: new Date().toISOString()
      }),
      JSON.stringify({ content_type: 'application/json', type: 'event' }),
      JSON.stringify(event)
    ].join('\n')
  }

  const encodeLog = (entry: LogEntry): EncodedRecord => {
    // Spread and `Object.fromEntries` define own properties, so a
    // `__proto__` key is kept.
    const attributes: Record<string, SentryAttribute> = {
      ...staticAttributes,
      ...Object.fromEntries(
        Object.entries(flattenMeta(entry.meta)).map(([key, value]) => [
          key,
          toSentryAttribute(value)
        ])
      ),
      ...namedAttributes
    }
    const userId = idValue(getPath(entry.meta, USER_ID_PATH))
    if (userId !== undefined && !Object.hasOwn(attributes, 'user.id')) {
      attributes['user.id'] = toSentryAttribute(userId)
    }
    const { spanId, traceId } = traceIds(entry.meta)
    return {
      text: JSON.stringify({
        attributes,
        body: defaultBody(entry),
        level: SENTRY_LEVEL[entry.level],
        timestamp: entry.timestamp.getTime() / MILLIS_PER_SECOND,
        trace_id: traceId ?? randomHex(TRACE_ID_BYTES),
        ...(traceId && spanId && { span_id: spanId })
      })
    }
  }

  const writeLogs = (records: EncodedRecord[]): string =>
    [
      JSON.stringify({ dsn, sent_at: new Date().toISOString() }),
      JSON.stringify({
        content_type: 'application/vnd.sentry.items.log+json',
        item_count: records.length,
        type: 'log'
      }),
      `{"items":[${jsonItems(records)}]}`
    ].join('\n')

  const headers = {
    'Content-Type': 'application/x-sentry-envelope',
    'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=logixlysia, sentry_key=${publicKey}`
  }
  const logs = createAdapterTransport({
    encode: encodeLog,
    headers,
    name: 'Sentry',
    options: {
      ...options,
      maxEntriesPerRequest: options.maxEntriesPerRequest ?? 100
    },
    url: envelopeUrl,
    write: writeLogs
  })
  if (!options.issues) {
    return logs
  }

  // Sentry takes one event per envelope and no logs beside it, so events
  // have their own queue; it also keeps a rate limit on one kind from
  // holding back the other.
  const issues = createAdapterTransport({
    encode: entry => ({ text: eventEnvelope(entry) }),
    headers,
    name: 'Sentry',
    options: { ...options, maxEntriesPerRequest: 1 },
    url: envelopeUrl,
    write: jsonItems
  })
  return {
    close: (closeOptions?: { signal?: AbortSignal }) =>
      waitAll([logs.close(closeOptions), issues.close(closeOptions)]),
    flush: (flushOptions?: { signal?: AbortSignal }) =>
      waitAll([logs.flush(flushOptions), issues.flush(flushOptions)]),
    log: onlyReads((level, message, meta, details) => {
      const logged = logs.log(level, message, meta, details)
      if (!opensIssue(level, meta)) {
        return logged
      }
      return waitAll([logged, issues.log(level, message, meta, details)])
    }),
    minLevel: logs.minLevel
  }
}

export type { AdapterTransport } from './adapters/shared'
