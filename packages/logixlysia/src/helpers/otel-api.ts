import { createRequire } from 'node:module'
import type * as otel from '@opentelemetry/api'

type OtelApi = typeof otel

let otelApi: OtelApi | null | undefined

export const getOtelApi = (): OtelApi | null => {
  if (otelApi === undefined) {
    try {
      otelApi = createRequire(import.meta.url)('@opentelemetry/api') as OtelApi
    } catch {
      // A CommonJS bundle leaves import.meta.url undefined and createRequire
      // throws, which reads the same as OpenTelemetry not being installed.
      otelApi = null
    }
  }
  return otelApi
}

export const resetOtelApi = (): void => {
  otelApi = undefined
}
