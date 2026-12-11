import {
  createAdapterTransport,
  defaultBody,
  envString,
  stripTrailingSlashes,
  toUnixNanos,
  transportError
} from './adapters/shared'
import type {
  AdapterTransport,
  BatchTransportOptions,
  LogEntry,
  RejectedEntries
} from './adapters/shared'
import type { LogLevel } from './interfaces'
import { stringifyForLog } from './utils/json'

/** Loki's default answer when an operator has blocked ingestion: nothing in the push was stored. */
const HTTP_INGESTION_BLOCKED = 260

const HTTP_BAD_REQUEST = 400
// One per dropped entry: Loki's line-too-long and timestamp-range messages.
// Label errors name a whole stream, so a body with one cannot be counted.
const DROPPED_ENTRY =
  /^(?:(?<count>\d+) errors like: )?(?:max entry size '\d+' bytes exceeded for stream |entry for stream '.*' has timestamp too (?:old|new): )/isu

// Loki prefixes every group when there is more than one, and a label value
// can itself hold "; ", so only a "; " before a prefix separates two groups.
const GROUP_SEPARATOR = /; (?=\d+ errors like: )/u

/**
 * The entries Loki dropped from a push it stored the rest of: its
 * distributor answers 400 with one message per dropped entry, grouped as
 * `<n> errors like: <message>` and joined with `; `.
 */
const droppedEntries = (
  status: number,
  body: string
): RejectedEntries | undefined => {
  if (status !== HTTP_BAD_REQUEST) {
    return
  }
  let count = 0
  for (const part of body.trim().split(GROUP_SEPARATOR)) {
    const match = DROPPED_ENTRY.exec(part)
    if (!match) {
      return
    }
    count += match.groups?.count === undefined ? 1 : Number(match.groups.count)
  }
  return { count, detail: body }
}

const PUSH_PATH = '/loki/api/v1/push'
const DEFAULT_SERVICE_NAME = 'logixlysia'
const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/u

const recordService = (entry: LogEntry): string | undefined => {
  const { service } = entry.meta
  return typeof service === 'string' && service !== '' ? service : undefined
}

// Loki answers a bad label name with a 400 it marks as not retryable,
// and the labels never change, so every push would fail.
const assertSendableLabels = (labels: Record<string, string>): void => {
  for (const [name, value] of Object.entries(labels)) {
    if (!LABEL_NAME.test(name) || name.startsWith('__')) {
      throw transportError(
        'Loki',
        `invalid label name '${name}': Loki accepts names that match [a-zA-Z_][a-zA-Z0-9_]* and do not start with __`
      )
    }
    if (typeof value !== 'string') {
      throw transportError('Loki', `label '${name}' must have a string value`)
    }
  }
}

interface StreamBucket {
  entries: LogEntry[]
  level: LogLevel
  serviceName: string
}

export interface LokiTransportOptions extends BatchTransportOptions {
  /**
   * Extra static stream labels. Keep these low-cardinality — per-request
   * values belong in the log line, not in labels. `level` is always the
   * record's level. Names must match `[a-zA-Z_][a-zA-Z0-9_]*` and not start
   * with `__`; an invalid name throws when the transport is created.
   */
  labels?: Record<string, string>
  /**
   * With `username`, the basic-auth password; alone, a token sent as
   * `Authorization: Bearer`.
   * Falls back to `LOKI_PASSWORD`.
   */
  password?: string
  /**
   * Value of the `service_name` stream label.
   * Falls back to `labels.service_name`, then `LOKI_SERVICE_NAME`, then
   * `OTEL_SERVICE_NAME`, then the record's `service` (the plugin's `service`
   * option), then `'logixlysia'`.
   */
  serviceName?: string
  /**
   * Tenant ID sent as the `X-Scope-OrgID` header (multi-tenant Loki).
   * Falls back to `LOKI_TENANT_ID`.
   */
  tenantId?: string
  /**
   * Loki base URL, e.g. `http://localhost:3100`, or the full push URL. The
   * adapter appends `/loki/api/v1/push` unless the URL already ends with it.
   * Falls back to the `LOKI_URL` environment variable.
   */
  url?: string
  /**
   * Basic-auth username (Grafana Cloud instance ID).
   * Falls back to `LOKI_USERNAME`.
   */
  username?: string
}

/**
 * Creates a transport that pushes logs to Grafana Loki. Streams are labeled
 * with `service_name` and `level` (plus your static labels); the log line is
 * the message and full meta object as JSON, ready for LogQL's `| json`.
 *
 * @throws {Error} When no URL is configured, or a label name or value is one
 * Loki rejects.
 */
export const createLokiTransport = (
  options: LokiTransportOptions = {}
): AdapterTransport => {
  const rawUrl = options.url ?? envString('LOKI_URL')
  if (!rawUrl) {
    throw transportError(
      'Loki',
      'missing URL. Set LOKI_URL or pass url to createLokiTransport()'
    )
  }
  assertSendableLabels(options.labels ?? {})
  const configuredServiceName =
    options.serviceName ??
    options.labels?.service_name ??
    envString('LOKI_SERVICE_NAME') ??
    envString('OTEL_SERVICE_NAME')
  const username = options.username ?? envString('LOKI_USERNAME')
  const password = options.password ?? envString('LOKI_PASSWORD')
  const tenantId = options.tenantId ?? envString('LOKI_TENANT_ID')

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  }
  if (username && password) {
    headers.Authorization = `Basic ${Buffer.from(
      `${username}:${password}`
    ).toString('base64')}`
  } else if (password) {
    headers.Authorization = `Bearer ${password}`
  }
  if (tenantId) {
    headers['X-Scope-OrgID'] = tenantId
  }

  const body = (entries: LogEntry[]): string => {
    const buckets = new Map<string, StreamBucket>()
    for (const entry of entries) {
      const serviceName =
        configuredServiceName ?? recordService(entry) ?? DEFAULT_SERVICE_NAME
      const key = `${entry.level}:${serviceName}`
      const bucket = buckets.get(key)
      if (bucket) {
        bucket.entries.push(entry)
      } else {
        buckets.set(key, { entries: [entry], level: entry.level, serviceName })
      }
    }
    const streams = [...buckets.values()].map(bucket => ({
      stream: {
        ...options.labels,
        level: bucket.level,
        service_name: bucket.serviceName
      },
      values: bucket.entries.map(entry => [
        toUnixNanos(entry.timestamp),
        stringifyForLog({ ...entry.meta, message: defaultBody(entry) })
      ])
    }))

    return stringifyForLog({ streams })
  }

  const baseUrl = stripTrailingSlashes(rawUrl)
  const url = baseUrl.endsWith(PUSH_PATH) ? baseUrl : `${baseUrl}${PUSH_PATH}`

  return createAdapterTransport(
    {
      body,
      headers,
      name: 'Loki',
      options,
      url
    },
    { failureStatus: HTTP_INGESTION_BLOCKED, partial: droppedEntries }
  )
}

export type { AdapterTransport } from './adapters/shared'
