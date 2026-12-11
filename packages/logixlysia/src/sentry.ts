import {
  createHttpTransport,
  defaultBody,
  envString,
  flattenMeta,
  getPath,
  idValue,
  transportError,
  tryParseUrl,
  USER_ID_PATH
} from './adapters/shared'
import type {
  AdapterTransport,
  BatchTransportOptions,
  FlatValue,
  LogEntry
} from './adapters/shared'
import { traceIds } from './adapters/trace-ids'
import type { LogLevel } from './interfaces'

const MILLIS_PER_SECOND = 1000
const TRACE_ID_BYTES = 16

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

const randomTraceId = (): string => {
  const bytes = new Uint8Array(TRACE_ID_BYTES)
  crypto.getRandomValues(bytes)
  let hex = ''
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0')
  }
  return hex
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

  const envelope = (entries: LogEntry[]): string => {
    const items = entries.map(entry => {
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
        attributes,
        body: defaultBody(entry),
        level: SENTRY_LEVEL[entry.level],
        timestamp: entry.timestamp.getTime() / MILLIS_PER_SECOND,
        trace_id: traceId ?? randomTraceId(),
        ...(traceId && spanId && { span_id: spanId })
      }
    })
    return [
      JSON.stringify({ dsn, sent_at: new Date().toISOString() }),
      JSON.stringify({
        content_type: 'application/vnd.sentry.items.log+json',
        item_count: items.length,
        type: 'log'
      }),
      JSON.stringify({ items })
    ].join('\n')
  }

  return createHttpTransport({
    body: envelope,
    headers: {
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=logixlysia, sentry_key=${publicKey}`
    },
    name: 'Sentry',
    options: {
      ...options,
      maxEntriesPerRequest: options.maxEntriesPerRequest ?? 100
    },
    url: envelopeUrl
  })
}

export type { AdapterTransport } from './adapters/shared'
