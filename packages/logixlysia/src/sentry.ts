import {
  createAdapterTransport,
  defaultBody,
  envString,
  errorStatus,
  flattenMeta,
  getPath,
  idValue,
  jsonItems,
  stringAt,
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
import { isRecord } from './utils/is-record'
import { onlyReads } from './utils/shared-text'
import { frameLines } from './utils/stack'
import { readOrUnserializable } from './utils/unserializable'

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

const toSentryAttribute = (value: FlatValue) => {
  if (typeof value === 'number') {
    return { type: Number.isSafeInteger(value) ? 'integer' : 'double', value }
  }
  return { type: typeof value === 'boolean' ? 'boolean' : 'string', value }
}

/** An event or trace id, 32 hex characters. The last 16 make a span id. */
const randomId = (): string => crypto.randomUUID().replaceAll('-', '')

const LIBRARY_FILE = /^native$|^node:|\/node_modules\//u

/** The innermost 50 frames, oldest first, as Sentry wants them. */
const parseStack = (error: unknown) => {
  const frames: object[] = []
  for (const line of frameLines(error)) {
    const frame =
      line.length <= MAX_STACK_LINE_LENGTH && STACK_FRAME.exec(line)?.groups
    if (frame) {
      const { column, file = '', line: lineno, name } = frame
      frames.push({
        colno: Number(column),
        filename: file,
        function: name,
        in_app: !LIBRARY_FILE.test(file),
        lineno: Number(lineno)
      })
    }
    if (frames.length === MAX_STACK_FRAMES) {
      break
    }
  }
  return frames.toReversed()
}

const opensIssue = (
  level: LogLevel,
  meta: Record<string, unknown> | undefined
): boolean =>
  level === 'ERROR' &&
  isRecord(meta?.error) &&
  !(meta.error instanceof Date) &&
  (errorStatus(meta) ?? 500) >= 500

// Settles only once every queue has, so a failed event send cannot end a
// flush while the logs batch is still on the wire.
const waitAll = async (work: (Promise<void> | void)[]): Promise<void> => {
  for (const result of await Promise.allSettled(work)) {
    if (result.status === 'rejected') {
      throw result.reason
    }
  }
}

const PLACEHOLDER_BASE = 'http://placeholder.invalid'

// Only a parsed URL yields a path; cutting the raw string could leak a
// fragment, a host or credentials into the transaction.
const pathnameOf = (url: string): string | undefined =>
  URL.canParse(url, PLACEHOLDER_BASE)
    ? new URL(url, PLACEHOLDER_BASE).pathname
    : undefined

const invalidDsn = (problem: string): Error =>
  transportError(
    'Sentry',
    `invalid DSN (expected https://<public-key>@<host>/<project-id>; ${problem})`
  )

const parseDsn = (dsn: string) => {
  const url = tryParseUrl(dsn)
  if (!url) {
    throw invalidDsn('could not be parsed as a URL')
  }
  if (!url.username) {
    throw invalidDsn('missing public key')
  }
  const path = url.pathname.split('/').filter(Boolean)
  const projectId = path.pop()
  if (!projectId) {
    throw invalidDsn('missing project id')
  }
  const envelopePath = [...path, 'api', projectId, 'envelope'].join('/')
  return {
    envelopeUrl: `${url.protocol}//${url.host}/${envelopePath}/`,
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

  const tagAttributes: Record<string, object> = {}
  for (const [key, value] of Object.entries(options.tags ?? {})) {
    tagAttributes[key] = toSentryAttribute(value)
  }

  const eventEnvironment = environment ?? options.tags?.['sentry.environment']
  const eventRelease = release ?? options.tags?.['sentry.release']

  const encodeEvent = (entry: LogEntry): EncodedRecord => {
    const { meta } = entry
    const eventId = randomId()
    const frames = parseStack(meta.error)
    const method = stringAt(meta, 'request.method')
    const url = stringAt(meta, 'request.url')
    const path = stringAt(meta, 'request.route') ?? (url && pathnameOf(url))
    const { spanId, traceId } = traceIds(meta)
    const userId = idValue(getPath(meta, USER_ID_PATH))
    const event = {
      event_id: eventId,
      exception: {
        values: [
          {
            // The server caught the error and answered with a 5xx.
            mechanism: { handled: true, type: 'generic' },
            type: stringAt(meta, 'error.name') ?? 'Error',
            value: stringAt(meta, 'error.message') ?? defaultBody(entry),
            ...(frames.length > 0 && { stacktrace: { frames } })
          }
        ]
      },
      extra: flattenMeta(meta),
      level: 'error',
      logger: 'logixlysia',
      message: { formatted: defaultBody(entry) },
      platform: 'node',
      timestamp: entry.timestamp.getTime() / 1000,
      ...(eventEnvironment && { environment: eventEnvironment }),
      ...(eventRelease && { release: eventRelease }),
      ...(options.tags && { tags: options.tags }),
      ...((method || url) && { request: { method, url } }),
      ...(method && path && { transaction: `${method} ${path}` }),
      ...(userId && { user: { id: userId } }),
      ...(traceId && {
        contexts: {
          trace: {
            span_id: spanId ?? randomId().slice(16),
            trace_id: traceId
          }
        }
      })
    }
    return {
      text: [
        JSON.stringify({
          dsn,
          event_id: eventId,
          sent_at: new Date().toISOString()
        }),
        JSON.stringify({ content_type: 'application/json', type: 'event' }),
        JSON.stringify(event)
      ].join('\n')
    }
  }

  const encodeLog = (entry: LogEntry): EncodedRecord => {
    // Spread and `Object.fromEntries` define own properties, so a
    // `__proto__` key is kept.
    const attributes: Record<string, object> = {
      ...tagAttributes,
      ...Object.fromEntries(
        Object.entries(flattenMeta(entry.meta)).map(([key, value]) => [
          key,
          toSentryAttribute(value)
        ])
      ),
      ...(environment && {
        'sentry.environment': toSentryAttribute(environment)
      }),
      ...(release && { 'sentry.release': toSentryAttribute(release) })
    }
    const userId = idValue(getPath(entry.meta, USER_ID_PATH))
    if (userId && !Object.hasOwn(attributes, 'user.id')) {
      attributes['user.id'] = toSentryAttribute(userId)
    }
    const { spanId, traceId } = traceIds(entry.meta)
    return {
      text: JSON.stringify({
        attributes,
        body: defaultBody(entry),
        level: SENTRY_LEVEL[entry.level],
        timestamp: entry.timestamp.getTime() / 1000,
        trace_id: traceId ?? randomId(),
        ...(traceId && { span_id: spanId })
      })
    }
  }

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
    write: records =>
      [
        JSON.stringify({ dsn, sent_at: new Date().toISOString() }),
        JSON.stringify({
          content_type: 'application/vnd.sentry.items.log+json',
          item_count: records.length,
          type: 'log'
        }),
        `{"items":[${jsonItems(records)}]}`
      ].join('\n')
  })
  if (!options.issues) {
    return logs
  }

  // Sentry takes one event per envelope and no logs beside it, so events
  // have their own queue; it also keeps a rate limit on one kind from
  // holding back the other.
  const issues = createAdapterTransport({
    encode: encodeEvent,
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
      // An error that cannot be read opens no issue, and its log is still sent.
      return readOrUnserializable(() => opensIssue(level, meta)) === true
        ? waitAll([logged, issues.log(level, message, meta, details)])
        : logged
    }),
    minLevel: logs.minLevel
  }
}

export type { AdapterTransport } from './adapters/shared'
