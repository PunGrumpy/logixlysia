import { createOtlpCore, logsUrl, mergeHeaders } from './adapters/otlp-core'
import { envString, transportError } from './adapters/shared'
import type { AdapterTransport, BatchTransportOptions } from './adapters/shared'

/** W3C Baggage values are percent-encoded; keep the raw value if decoding fails. */
const decodeValue = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const parseKeyValueList = (raw: string): Record<string, string> => {
  const entries: Record<string, string> = {}
  for (const pair of raw.split(',')) {
    const separator = pair.indexOf('=')
    if (separator <= 0) {
      continue
    }
    const key = pair.slice(0, separator).trim()
    if (key) {
      entries[key] = decodeValue(pair.slice(separator + 1).trim())
    }
  }
  return entries
}

export interface OtlpTransportOptions extends BatchTransportOptions {
  /**
   * `gzip` compresses each request body and sends `Content-Encoding: gzip`.
   * Falls back to `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION`, then
   * `OTEL_EXPORTER_OTLP_COMPRESSION`.
   * @default 'none'
   */
  compression?: 'gzip' | 'none'
  /**
   * OTLP HTTP base URL — the adapter appends `/v1/logs` unless the URL
   * already ends with it. For a local collector this is typically
   * `http://localhost:4318`.
   * Falls back to `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` (used as-is, per the
   * OpenTelemetry spec), then `OTEL_EXPORTER_OTLP_ENDPOINT` (with the same
   * `/v1/logs` rule).
   */
  endpoint?: string
  /**
   * Extra request headers, e.g. vendor auth. Merged over the headers parsed
   * from `OTEL_EXPORTER_OTLP_LOGS_HEADERS`, or from
   * `OTEL_EXPORTER_OTLP_HEADERS` when that is unset (`k=v,k2=v2`).
   */
  headers?: Record<string, string>
  /**
   * Extra OTLP resource attributes, merged over `OTEL_RESOURCE_ATTRIBUTES` per key.
   * A `service.name` key is used only when `serviceName` is unset.
   */
  resourceAttributes?: Record<string, string>
  /**
   * Also send OpenTelemetry semantic-convention attributes next to the
   * usual ones: `http.request.method`, `http.route`, `url.path`,
   * `url.scheme`, `url.query`, `http.response.status_code`, `exception.*`
   * and `gen_ai.*`.
   * Nothing is renamed. The `gen_ai.*` names are still in development
   * upstream and may change.
   * @default false
   */
  semanticConventions?: boolean
  /**
   * Value of the `service.name` resource attribute.
   * Falls back to `service.name` in `resourceAttributes`, then
   * `OTEL_SERVICE_NAME`, then `service.name` in `OTEL_RESOURCE_ATTRIBUTES`.
   * @default 'logixlysia'
   */
  serviceName?: string
}

const resolveLogsUrl = (endpointOption: string | undefined): string => {
  if (endpointOption) {
    return logsUrl(endpointOption)
  }
  const logsEndpoint = envString('OTEL_EXPORTER_OTLP_LOGS_ENDPOINT')
  if (logsEndpoint) {
    return logsEndpoint
  }
  const genericEndpoint = envString('OTEL_EXPORTER_OTLP_ENDPOINT')
  if (genericEndpoint) {
    return logsUrl(genericEndpoint)
  }
  throw transportError(
    'OTLP',
    'missing endpoint. Set OTEL_EXPORTER_OTLP_ENDPOINT (or OTEL_EXPORTER_OTLP_LOGS_ENDPOINT) or pass endpoint to createOtlpTransport()'
  )
}

const isCompression = (value: unknown): value is 'gzip' | 'none' =>
  value === 'gzip' || value === 'none'

const resolveCompression = (
  compressionOption: OtlpTransportOptions['compression']
): 'gzip' | 'none' => {
  if (compressionOption !== undefined) {
    if (!isCompression(compressionOption)) {
      throw transportError(
        'OTLP',
        `compression must be 'gzip' or 'none', got ${String(compressionOption)}`
      )
    }
    return compressionOption
  }
  for (const variable of [
    'OTEL_EXPORTER_OTLP_LOGS_COMPRESSION',
    'OTEL_EXPORTER_OTLP_COMPRESSION'
  ]) {
    const raw = envString(variable)
    const value = raw?.trim().toLowerCase()
    if (!value) {
      continue
    }
    if (isCompression(value)) {
      return value
    }
    // Every OpenTelemetry SDK in the process reads these variables, and the
    // spec asks for a warning, not a failure, on a value it cannot use.
    console.warn(
      `[logixlysia] OTLP: ignoring ${variable}='${raw}'; expected 'gzip' or 'none'`
    )
  }
  return 'none'
}

/**
 * Creates a transport that ships logs to any OTLP/HTTP logs endpoint as JSON
 * (`ExportLogsServiceRequest`) — OpenTelemetry Collectors, Grafana Cloud,
 * New Relic, Honeycomb, SigNoz, and every other OTLP-compatible backend.
 * Meta fields become dot-notation log attributes (`request.method`,
 * `context.requestId`, …).
 *
 * @throws {Error} When no endpoint is configured.
 */
export const createOtlpTransport = (
  options: OtlpTransportOptions = {}
): AdapterTransport => {
  const headersEnv =
    envString('OTEL_EXPORTER_OTLP_LOGS_HEADERS') ??
    envString('OTEL_EXPORTER_OTLP_HEADERS')
  const envHeaders = headersEnv ? parseKeyValueList(headersEnv) : {}
  const { 'service.name': envServiceName, ...envAttributes } =
    Object.fromEntries(
      Object.entries(
        parseKeyValueList(envString('OTEL_RESOURCE_ATTRIBUTES') ?? '')
      ).map(([key, value]) => [decodeValue(key), value])
    )

  return createOtlpCore({
    compression: resolveCompression(options.compression),
    headers: mergeHeaders(envHeaders, options.headers ?? {}),
    name: 'OTLP',
    options,
    resourceAttributes: { ...envAttributes, ...options.resourceAttributes },
    semanticConventions: options.semanticConventions,
    serviceName:
      options.serviceName ??
      options.resourceAttributes?.['service.name'] ??
      envString('OTEL_SERVICE_NAME') ??
      envServiceName ??
      'logixlysia',
    url: resolveLogsUrl(options.endpoint)
  })
}

export type { AdapterTransport } from './adapters/shared'
