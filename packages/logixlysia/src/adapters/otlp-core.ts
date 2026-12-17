import {
  createAdapterTransport,
  defaultBody,
  flattenMeta,
  getPath,
  idValue,
  isPlainObject,
  OTEL_SEVERITY,
  stripTrailingSlashes,
  toUnixNanos,
  transportError,
  tryParseUrl,
  USER_ID_PATH
} from './shared'
import type {
  AdapterTransport,
  BatchTransportOptions,
  FlatValue,
  LogEntry,
  RejectedEntries
} from './shared'
import { traceIds } from './trace-ids'

interface OtlpAnyValue {
  arrayValue?: { values: OtlpAnyValue[] }
  boolValue?: boolean
  doubleValue?: number
  intValue?: string
  stringValue?: string
}

interface OtlpAttribute {
  key: string
  value: OtlpAnyValue
}

const toOtlpValue = (value: FlatValue): OtlpAnyValue => {
  if (typeof value === 'boolean') {
    return { boolValue: value }
  }
  if (typeof value === 'number') {
    return Number.isSafeInteger(value)
      ? { intValue: String(value) }
      : { doubleValue: value }
  }
  return { stringValue: value }
}

const toOtlpAttributes = (flat: Record<string, FlatValue>): OtlpAttribute[] =>
  Object.entries(flat).map(([key, value]) => ({
    key,
    value: toOtlpValue(value)
  }))

const asString = (value: FlatValue | undefined): OtlpAnyValue | undefined =>
  typeof value === 'string' ? { stringValue: value } : undefined

const asInteger = (value: FlatValue | undefined): OtlpAnyValue | undefined =>
  Number.isSafeInteger(value) ? { intValue: String(value) } : undefined

const userIdValue = (
  value: FlatValue | undefined
): OtlpAnyValue | undefined => {
  const id = idValue(value)
  return id === undefined ? undefined : { stringValue: id }
}

// The methods the HTTP conventions name. A job or WebSocket record carries a
// made-up request with another method, and must not read as an HTTP request.
const HTTP_METHODS = new Set([
  'CONNECT',
  'DELETE',
  'GET',
  'HEAD',
  'OPTIONS',
  'PATCH',
  'POST',
  'PUT',
  'QUERY',
  'TRACE'
])

const semconvAttributes = (
  flat: Record<string, FlatValue>
): OtlpAttribute[] => {
  const method = flat['request.method']
  const isHttp = typeof method === 'string' && HTTP_METHODS.has(method)
  const rawUrl = flat['request.url']
  const url =
    isHttp && typeof rawUrl === 'string' ? tryParseUrl(rawUrl) : undefined
  const query = url?.search.slice(1)
  const finishReason = flat['context.ai.finishReason']
  const candidates: [key: string, value: OtlpAnyValue | undefined][] = [
    ['http.request.method', isHttp ? asString(method) : undefined],
    ['http.route', isHttp ? asString(flat['request.route']) : undefined],
    ['url.path', url && { stringValue: url.pathname }],
    ['url.scheme', url && { stringValue: url.protocol.slice(0, -1) }],
    ['url.query', query ? { stringValue: query } : undefined],
    ['http.response.status_code', isHttp ? asInteger(flat.status) : undefined],
    ['exception.type', asString(flat['error.name'])],
    ['exception.message', asString(flat['error.message'])],
    ['exception.stacktrace', asString(flat['error.stack'])],
    ['user.id', userIdValue(flat[USER_ID_PATH])],
    ['gen_ai.request.model', asString(flat['context.ai.model'])],
    ['gen_ai.provider.name', asString(flat['context.ai.provider'])],
    ['gen_ai.usage.input_tokens', asInteger(flat['context.ai.inputTokens'])],
    ['gen_ai.usage.output_tokens', asInteger(flat['context.ai.outputTokens'])],
    [
      'gen_ai.response.finish_reasons',
      typeof finishReason === 'string'
        ? { arrayValue: { values: [{ stringValue: finishReason }] } }
        : undefined
    ]
  ]
  return candidates.flatMap(([key, value]) =>
    value && !Object.hasOwn(flat, key) ? [{ key, value }] : []
  )
}

const TRACE_FLAGS = /^[\da-f]{2}$/u
const HEX_RADIX = 16

const traceFlags = (value: unknown): number | undefined => {
  if (typeof value !== 'string') {
    return
  }
  const hex = value.toLowerCase()
  return TRACE_FLAGS.test(hex) ? Number.parseInt(hex, HEX_RADIX) : undefined
}

interface OtlpTraceFields {
  flags?: number
  spanId?: string
  traceId?: string
}

const traceFields = (meta: Record<string, unknown>): OtlpTraceFields => {
  const { spanId, traceId } = traceIds(meta)
  const flags = traceFlags(getPath(meta, 'context.trace_flags'))
  return {
    ...(traceId && { traceId }),
    ...(spanId && { spanId }),
    ...(traceId && flags !== undefined && { flags })
  }
}

const INT64_DIGITS = /^\d+$/u

const rejectedLogRecords = (response: unknown): RejectedEntries | undefined => {
  if (!isPlainObject(response)) {
    return
  }
  const { partialSuccess } = response
  if (!isPlainObject(partialSuccess)) {
    return
  }
  const { errorMessage, rejectedLogRecords: count } = partialSuccess
  if (
    typeof count !== 'number' &&
    !(typeof count === 'string' && INT64_DIGITS.test(count))
  ) {
    return
  }
  return {
    count: Number(count),
    detail: typeof errorMessage === 'string' ? errorMessage : undefined
  }
}

const LOGS_PATH = '/v1/logs'

// https://opentelemetry.io/docs/specs/otlp/#retryable-response-codes: any
// other 4xx or 5xx MUST NOT be retried.
const RETRYABLE_STATUSES = new Set([408, 429, 502, 503, 504])
const isRetryableStatus = (status: number): boolean =>
  RETRYABLE_STATUSES.has(status)

export const logsUrl = (baseUrl: string): string => {
  const url = stripTrailingSlashes(baseUrl)
  return url.endsWith(LOGS_PATH) ? url : `${url}${LOGS_PATH}`
}

export interface OtlpCoreInput {
  attributes?: (entry: LogEntry) => Record<string, FlatValue>
  compression?: 'gzip' | 'none'
  headers: Record<string, string>
  name: string
  options: BatchTransportOptions
  resourceAttributes: Record<string, string>
  semanticConventions?: boolean
  serviceName: string
  url: string
}

export const mergeHeaders = (
  ...layers: Record<string, string>[]
): Record<string, string> => {
  const headers = new Map<string, [string, string]>()
  for (const layer of layers) {
    for (const [name, value] of Object.entries(layer)) {
      headers.set(name.toLowerCase(), [name, value])
    }
  }
  return Object.fromEntries(headers.values())
}

export const createOtlpCore = (input: OtlpCoreInput): AdapterTransport => {
  const { semanticConventions } = input
  if (
    semanticConventions !== undefined &&
    typeof semanticConventions !== 'boolean'
  ) {
    throw transportError(
      input.name,
      `semanticConventions must be true or false, got ${semanticConventions === null ? 'null' : typeof semanticConventions}`
    )
  }

  const resourceAttributes = toOtlpAttributes({
    ...input.resourceAttributes,
    'service.name': input.serviceName
  })

  const recordAttributes = (entry: LogEntry): Record<string, FlatValue> => {
    const flat = flattenMeta(entry.meta)
    return input.attributes ? { ...flat, ...input.attributes(entry) } : flat
  }

  const recordOtlpAttributes = (entry: LogEntry): OtlpAttribute[] => {
    if (semanticConventions !== true) {
      return toOtlpAttributes(recordAttributes(entry))
    }
    const flat = recordAttributes(entry)
    return [...toOtlpAttributes(flat), ...semconvAttributes(flat)]
  }

  const body = (entries: LogEntry[]): string =>
    JSON.stringify({
      resourceLogs: [
        {
          resource: { attributes: resourceAttributes },
          scopeLogs: [
            {
              logRecords: entries.map(entry => ({
                attributes: recordOtlpAttributes(entry),
                body: { stringValue: defaultBody(entry) },
                ...traceFields(entry.meta),
                severityNumber: OTEL_SEVERITY[entry.level],
                severityText: entry.level,
                timeUnixNano: toUnixNanos(entry.timestamp)
              })),
              scope: { name: 'logixlysia' }
            }
          ]
        }
      ]
    })

  return createAdapterTransport(
    {
      body,
      headers: mergeHeaders(
        { 'Content-Type': 'application/json' },
        input.headers
      ),
      name: input.name,
      options: input.options,
      rejected: rejectedLogRecords,
      url: input.url
    },
    { compression: input.compression, retryableStatus: isRetryableStatus }
  )
}
