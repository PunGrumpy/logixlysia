import { createOtlpCore, mergeHeaders } from './adapters/otlp-core'
import {
  envString,
  stripTrailingSlashes,
  transportError
} from './adapters/shared'
import type { AdapterTransport, BatchTransportOptions } from './adapters/shared'

const LOGS_PATH = '/v1/logs'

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
   * OTLP HTTP base URL — the adapter appends `/v1/logs`. For a local
   * collector this is typically `http://localhost:4318`.
   * Falls back to `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` (used as-is, per the
   * OpenTelemetry spec), then `OTEL_EXPORTER_OTLP_ENDPOINT` (with `/v1/logs`
   * appended).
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
   * Value of the `service.name` resource attribute.
   * Falls back to `service.name` in `resourceAttributes`, then
   * `OTEL_SERVICE_NAME`, then `service.name` in `OTEL_RESOURCE_ATTRIBUTES`.
   * @default 'logixlysia'
   */
  serviceName?: string
}

const resolveLogsUrl = (endpointOption: string | undefined): string => {
  if (endpointOption) {
    return `${stripTrailingSlashes(endpointOption)}${LOGS_PATH}`
  }
  const logsEndpoint = envString('OTEL_EXPORTER_OTLP_LOGS_ENDPOINT')
  if (logsEndpoint) {
    return logsEndpoint
  }
  const genericEndpoint = envString('OTEL_EXPORTER_OTLP_ENDPOINT')
  if (genericEndpoint) {
    return `${stripTrailingSlashes(genericEndpoint)}${LOGS_PATH}`
  }
  throw transportError(
    'OTLP',
    'missing endpoint. Set OTEL_EXPORTER_OTLP_ENDPOINT (or OTEL_EXPORTER_OTLP_LOGS_ENDPOINT) or pass endpoint to createOtlpTransport()'
  )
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
    headers: mergeHeaders(envHeaders, options.headers ?? {}),
    name: 'OTLP',
    options,
    resourceAttributes: { ...envAttributes, ...options.resourceAttributes },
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
