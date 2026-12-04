import {
  createHttpTransport,
  defaultBody,
  envString,
  transportError
} from './adapters/shared'
import type {
  AdapterTransport,
  BatchTransportOptions,
  LogEntry
} from './adapters/shared'
import { stringifyForLog } from './utils/json'

const DEFAULT_SITE = 'datadoghq.com'
const DEFAULT_SOURCE = 'logixlysia'

const recordService = (entry: LogEntry): string | undefined => {
  const { service } = entry.meta
  return typeof service === 'string' && service !== '' ? service : undefined
}

export interface DatadogTransportOptions extends BatchTransportOptions {
  /**
   * Datadog API key, sent as the `DD-API-KEY` header.
   * Falls back to the `DD_API_KEY` environment variable.
   */
  apiKey?: string
  /**
   * Hostname reported with each log.
   * Falls back to `DD_HOSTNAME`; omitted when unset.
   */
  hostname?: string
  /**
   * `service` facet on each log.
   * Falls back to `DD_SERVICE`, then the record's `service` (the plugin's
   * `service` option), then `'logixlysia'`.
   */
  service?: string
  /**
   * Datadog site: `datadoghq.com` (US1), `datadoghq.eu` (EU),
   * `us3.datadoghq.com`, `us5.datadoghq.com`, `ap1.datadoghq.com`, …
   * Falls back to `DD_SITE`.
   * @default 'datadoghq.com'
   */
  site?: string
  /** `ddsource` facet on each log. @default 'logixlysia' */
  source?: string
  /** Tags rendered into `ddtags` as `key:value,key2:value2`. */
  tags?: Record<string, string>
}

/**
 * Creates a transport that ships logs to Datadog via the v2 logs intake API.
 * The log level lands in the `status` attribute (Datadog's default status
 * remapper). Meta fields ride along as searchable attributes, except that
 * `ddsource`, `message`, `service`, `status` and `timestamp` are reserved.
 * `tags` overwrite `meta.ddtags`, `hostname` (or `DD_HOSTNAME`) overwrites
 * `meta.hostname`, and a numeric `meta.status` is moved to `http.status_code`,
 * replacing `meta.http`.
 *
 * @throws {Error} When no API key is configured.
 */
export const createDatadogTransport = (
  options: DatadogTransportOptions = {}
): AdapterTransport => {
  const apiKey = options.apiKey ?? envString('DD_API_KEY')
  if (!apiKey) {
    throw transportError(
      'Datadog',
      'missing API key. Set DD_API_KEY or pass apiKey to createDatadogTransport()'
    )
  }
  const site = options.site ?? envString('DD_SITE') ?? DEFAULT_SITE
  const configuredService = options.service ?? envString('DD_SERVICE')
  const hostname = options.hostname ?? envString('DD_HOSTNAME')
  const source = options.source ?? DEFAULT_SOURCE
  const ddtags = Object.entries(options.tags ?? {})
    .map(([key, value]) => `${key}:${value}`)
    .join(',')

  const toEvent = (entry: LogEntry): Record<string, unknown> => {
    const event: Record<string, unknown> = {
      ...entry.meta,
      ddsource: source,
      message: defaultBody(entry),
      service: configuredService ?? recordService(entry) ?? DEFAULT_SOURCE,
      status: entry.level.toLowerCase(),
      timestamp: entry.timestamp.toISOString()
    }
    if (ddtags) {
      event.ddtags = ddtags
    }
    if (hostname) {
      event.hostname = hostname
    }
    if (typeof entry.meta.status === 'number') {
      event.http = { status_code: entry.meta.status }
    }
    return event
  }

  return createHttpTransport({
    body: entries => stringifyForLog(entries.map(toEvent)),
    headers: {
      'Content-Type': 'application/json',
      'DD-API-KEY': apiKey
    },
    name: 'Datadog',
    options,
    url: `https://http-intake.logs.${site}/api/v2/logs`
  })
}

export type { AdapterTransport } from './adapters/shared'
