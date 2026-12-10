import { createOtlpCore, logsUrl } from './adapters/otlp-core'
import { envString, transportError } from './adapters/shared'
import type { AdapterTransport, BatchTransportOptions } from './adapters/shared'

const DEFAULT_ENDPOINT = 'https://in-otel.hyperdx.io'

export interface HyperDXTransportOptions extends BatchTransportOptions {
  /**
   * HyperDX ingestion API key, sent as the `authorization` header.
   * Falls back to the `HYPERDX_API_KEY` environment variable.
   */
  apiKey?: string
  /**
   * OTLP HTTP base URL — the adapter appends `/v1/logs` unless the URL
   * already ends with it. Self-hosted collectors listen on port 4318 by
   * default.
   * Falls back to `HYPERDX_OTLP_ENDPOINT`.
   * @default 'https://in-otel.hyperdx.io'
   */
  endpoint?: string
  /**
   * Extra OTLP resource attributes merged next to `service.name`.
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
   * `HYPERDX_SERVICE_NAME`, then `OTEL_SERVICE_NAME`.
   * @default 'logixlysia'
   */
  serviceName?: string
}

/**
 * Creates a transport that ships logs to HyperDX as OTLP JSON
 * (`ExportLogsServiceRequest`) over HTTP. Meta fields become dot-notation log
 * attributes (`request.method`, `context.requestId`, …) so they are searchable
 * in the HyperDX UI.
 *
 * @throws {Error} When no API key is configured.
 */
export const createHyperDXTransport = (
  options: HyperDXTransportOptions = {}
): AdapterTransport => {
  const apiKey = options.apiKey ?? envString('HYPERDX_API_KEY')
  if (!apiKey) {
    throw transportError(
      'HyperDX',
      'missing API key. Set HYPERDX_API_KEY or pass apiKey to createHyperDXTransport()'
    )
  }

  return createOtlpCore({
    headers: { authorization: apiKey },
    name: 'HyperDX',
    options,
    resourceAttributes: options.resourceAttributes ?? {},
    semanticConventions: options.semanticConventions,
    serviceName:
      options.serviceName ??
      options.resourceAttributes?.['service.name'] ??
      envString('HYPERDX_SERVICE_NAME') ??
      envString('OTEL_SERVICE_NAME') ??
      'logixlysia',
    url: logsUrl(
      options.endpoint ?? envString('HYPERDX_OTLP_ENDPOINT') ?? DEFAULT_ENDPOINT
    )
  })
}

export type { AdapterTransport } from './adapters/shared'
