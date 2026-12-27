import type {
  AdapterTransport,
  BatchTransportOptions
} from '../../src/adapters/shared'
import { createAxiomTransport } from '../../src/axiom'
import { createBetterStackTransport } from '../../src/better-stack'
import { createClickHouseTransport } from '../../src/clickhouse'
import { createDatadogTransport } from '../../src/datadog'
import { createHyperDXTransport } from '../../src/hyperdx'
import { createLokiTransport } from '../../src/loki'
import { createOtlpTransport } from '../../src/otlp'
import {
  createPostHogLogsTransport,
  createPostHogTransport
} from '../../src/posthog'
import { createSentryTransport } from '../../src/sentry'

/** One of each built-in adapter, for a test that stubs `fetch`. */
export const everyAdapter = (
  options: BatchTransportOptions = {}
): Record<string, AdapterTransport> => {
  const key = { ...options, apiKey: 'fake-key' }
  return {
    axiom: createAxiomTransport({ ...key, dataset: 'logs' }),
    betterStack: createBetterStackTransport({
      ...options,
      sourceToken: 'fake'
    }),
    clickhouse: createClickHouseTransport({
      ...options,
      url: 'https://clickhouse.example'
    }),
    datadog: createDatadogTransport(key),
    hyperdx: createHyperDXTransport(key),
    loki: createLokiTransport({ ...options, url: 'https://loki.example' }),
    otlp: createOtlpTransport({ ...options, endpoint: 'https://otlp.example' }),
    posthog: createPostHogTransport(key),
    posthogLogs: createPostHogLogsTransport(key),
    sentry: createSentryTransport({
      ...options,
      dsn: 'https://fake@sentry.example/1'
    })
  }
}
