import {
  createAdapterTransport,
  defaultBody,
  flattenMeta,
  getPath,
  idValue,
  jsonItems,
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

const toOtlpValue = (value: FlatValue) => {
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

const toOtlpAttributes = (flat: Record<string, FlatValue>) =>
  Object.entries(flat).map(([key, value]) => ({
    key,
    value: toOtlpValue(value)
  }))

const asString = (value: FlatValue | undefined) =>
  typeof value === 'string' ? toOtlpValue(value) : undefined

const asInteger = (value: FlatValue | undefined) =>
  Number.isSafeInteger(value) ? { intValue: String(value) } : undefined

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

const semconvAttributes = (flat: Record<string, FlatValue>) => {
  // A job or WebSocket record carries a made-up request with another method,
  // and must not read as an HTTP request.
  const http = HTTP_METHODS.has(String(flat['request.method'])) ? flat : {}
  const url = tryParseUrl(String(http['request.url']))
  const finishReason = asString(flat['context.ai.finishReason'])
  const candidates: [key: string, value: object | undefined][] = [
    ['http.request.method', asString(http['request.method'])],
    ['http.route', asString(http['request.route'])],
    ['url.path', asString(url?.pathname)],
    ['url.scheme', asString(url?.protocol.slice(0, -1))],
    ['url.query', asString(url?.search.slice(1) || undefined)],
    ['http.response.status_code', asInteger(http.status)],
    ['exception.type', asString(flat['error.name'])],
    ['exception.message', asString(flat['error.message'])],
    ['exception.stacktrace', asString(flat['error.stack'])],
    ['user.id', asString(idValue(flat[USER_ID_PATH]))],
    ['gen_ai.request.model', asString(flat['context.ai.model'])],
    ['gen_ai.provider.name', asString(flat['context.ai.provider'])],
    ['gen_ai.usage.input_tokens', asInteger(flat['context.ai.inputTokens'])],
    ['gen_ai.usage.output_tokens', asInteger(flat['context.ai.outputTokens'])],
    [
      'gen_ai.response.finish_reasons',
      finishReason && { arrayValue: { values: [finishReason] } }
    ]
  ]
  return candidates.flatMap(([key, value]) =>
    value && !Object.hasOwn(flat, key) ? [{ key, value }] : []
  )
}

const TRACE_FLAGS = /^[\da-f]{2}$/iu

const traceFields = (meta: Record<string, unknown>) => {
  const { spanId, traceId } = traceIds(meta)
  const flags = getPath(meta, 'context.trace_flags')
  return {
    ...(traceId && { traceId }),
    ...(spanId && { spanId }),
    ...(traceId &&
      typeof flags === 'string' &&
      TRACE_FLAGS.test(flags) && { flags: Number.parseInt(flags, 16) })
  }
}

const INT64_DIGITS = /^\d+$/u

/** `createAdapterTransport` checks the values, so any other reply counts as nothing rejected. */
interface ExportLogsReply {
  partialSuccess?: {
    errorMessage?: string
    rejectedLogRecords?: number | string
  }
}

const rejectedLogRecords = (response: unknown): RejectedEntries | undefined => {
  const { errorMessage: detail, rejectedLogRecords: count } =
    (response as ExportLogsReply | null)?.partialSuccess ?? {}
  return typeof count === 'number' ||
    (typeof count === 'string' && INT64_DIGITS.test(count))
    ? { count: Number(count), detail }
    : undefined
}

const LOGS_PATH = '/v1/logs'

// https://opentelemetry.io/docs/specs/otlp/#retryable-response-codes: any
// other 4xx or 5xx MUST NOT be retried.
const RETRYABLE_STATUSES = new Set([408, 429, 502, 503, 504])

export const logsUrl = (baseUrl: string): string => {
  const url = stripTrailingSlashes(baseUrl)
  return url.endsWith(LOGS_PATH) ? url : `${url}${LOGS_PATH}`
}

export const mergeHeaders = (
  ...layers: Record<string, string>[]
): Record<string, string> => {
  const headers = new Map<string, [string, string]>()
  for (const [name, value] of layers.flatMap(layer => Object.entries(layer))) {
    headers.set(name.toLowerCase(), [name, value])
  }
  return Object.fromEntries(headers.values())
}

interface OtlpCoreInput {
  attributes?: (entry: LogEntry) => Record<string, FlatValue>
  compression?: 'gzip' | 'none'
  envAttributes?: Record<string, string>
  envServiceName?: string
  headers: Record<string, string>
  name: string
  options: BatchTransportOptions & {
    resourceAttributes?: Record<string, string>
    serviceName?: string
  }
  semanticConventions?: boolean
  url: string
}

export const createOtlpCore = ({
  attributes,
  envAttributes,
  envServiceName,
  headers,
  semanticConventions,
  ...input
}: OtlpCoreInput): AdapterTransport => {
  if (
    semanticConventions !== undefined &&
    typeof semanticConventions !== 'boolean'
  ) {
    throw transportError(
      input.name,
      `semanticConventions must be true or false, got ${semanticConventions === null ? 'null' : typeof semanticConventions}`
    )
  }

  const { resourceAttributes, serviceName } = input.options
  const resource = JSON.stringify({
    attributes: toOtlpAttributes({
      ...envAttributes,
      ...resourceAttributes,
      'service.name':
        serviceName ??
        resourceAttributes?.['service.name'] ??
        envServiceName ??
        'logixlysia'
    })
  })

  const recordAttributes = (entry: LogEntry) => {
    const flat = { ...flattenMeta(entry.meta), ...attributes?.(entry) }
    return [
      ...toOtlpAttributes(flat),
      ...(semanticConventions ? semconvAttributes(flat) : [])
    ]
  }

  return createAdapterTransport({
    ...input,
    encode: entry => ({
      text: JSON.stringify({
        attributes: recordAttributes(entry),
        body: { stringValue: defaultBody(entry) },
        ...traceFields(entry.meta),
        severityNumber: OTEL_SEVERITY[entry.level],
        severityText: entry.level,
        timeUnixNano: toUnixNanos(entry.timestamp)
      })
    }),
    headers: mergeHeaders({ 'Content-Type': 'application/json' }, headers),
    rejected: rejectedLogRecords,
    retryableStatus: status => RETRYABLE_STATUSES.has(status),
    write: records =>
      `{"resourceLogs":[{"resource":${resource},"scopeLogs":[{"logRecords":[${jsonItems(records)}],"scope":{"name":"logixlysia"}}]}]}`
  })
}
