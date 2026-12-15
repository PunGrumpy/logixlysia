// Run by otel-real.test.ts in a child process: the mock in otel-mock.test.ts
// replaces @opentelemetry/api for the whole test process.
import { context, propagation, SpanKind, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider
} from '@opentelemetry/sdk-trace'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { otelEnricher } from '../../src/otel'
import { waitFor } from '../_helpers/wait-for'

const order = process.argv.at(2)
const exporter = new InMemorySpanExporter()
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
trace.setGlobalTracerProvider(
  new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter })]
  })
)
const tracer = trace.getTracer('logixlysia-test')

// What a tracing plugin does: one SERVER span per request, active while
// Elysia handles it. Elysia 1.4 calls a wrap once per request with the
// request, Elysia 2 once per fetch handler with the app; both then call the
// returned function with the request, so the span starts there.
const tracing = new Elysia({ name: 'tracing' }).wrap(
  fn =>
    (request: Request, ...rest: unknown[]) => {
      const parent = propagation.extract(
        context.active(),
        Object.fromEntries(request.headers)
      )
      return tracer.startActiveSpan(
        'request',
        { kind: SpanKind.SERVER },
        parent,
        span =>
          context.with(trace.setSpan(parent, span), async () => {
            try {
              return await (fn as (...input: unknown[]) => unknown)(
                request,
                ...rest
              )
            } finally {
              span.end()
            }
          })
      )
    }
)

const lines: { context: unknown; message: string }[] = []
const logging = logixlysia({
  config: {
    enrichers: [otelEnricher()],
    transports: [
      {
        log: (_level, message, meta) => {
          lines.push({ context: meta?.context, message })
        }
      }
    ],
    useTransportsOnly: true
  }
})

const base = new Elysia()
const app = (
  order === 'tracing-first'
    ? base.use(tracing).use(logging)
    : base.use(logging).use(tracing)
).get('/hello', ({ log }) => {
  log.info('in handler')
  return 'ok'
})

await app.handle(new Request('http://localhost/hello'))
await waitFor(() => exporter.getFinishedSpans().length > 0)

const spans = exporter.getFinishedSpans().map(span => ({
  kind: span.kind,
  spanId: span.spanContext().spanId,
  traceId: span.spanContext().traceId
}))
console.log(JSON.stringify({ lines, spans }))
