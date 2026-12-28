// Run by otel-real.test.ts in a child process, for the reason real-otel-app.ts
// gives. With no tracer provider, the span that OpenTelemetry starts has ids
// that are all zeros. The SDK gives the same one where tracing is suppressed.
import { context, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { traceparentEnricher } from '../../src/enrichers'
import { injectTraceContext, otelEnricher } from '../../src/otel'
import { createMemoryTransport } from '../../src/testing'

const traceparent = process.argv.at(2) ?? ''
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())

const memory = createMemoryTransport()
let injected: unknown
const app = new Elysia()
  .use(
    logixlysia({
      config: {
        enrichers: [traceparentEnricher(), otelEnricher()],
        transports: [memory],
        useTransportsOnly: true
      }
    })
  )
  .get('/', ({ request, store }) => {
    injected = injectTraceContext(store.logger, request)
    return 'ok'
  })

await trace
  .getTracer('logixlysia-test')
  .startActiveSpan('request', () =>
    app.handle(new Request('http://localhost/', { headers: { traceparent } }))
  )
console.log(
  JSON.stringify({
    context: memory.last()?.context,
    injected: injected ?? null
  })
)
