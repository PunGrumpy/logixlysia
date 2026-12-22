---
name: logixlysia
description: Coding guidelines, API usage, and configuration standards for using the Logixlysia logger plugin in Elysia.js applications.
---

# Logixlysia API & Coding Standards

Keep this file in sync with `packages/logixlysia/package.json#exports`.

Logixlysia is an opinionated, high-performance logger plugin for **Elysia.js** applications. It provides request-scoped logging, structured logging via **Pino**, context propagation, automatic PII redaction, and WebSocket tracing.

## Exports by subpath

Import each name from the subpath in its row.

| Import from | Exports | What they are for |
| --- | --- | --- |
| `logixlysia` | `logixlysia` (also the default export), `createLogger`, `flushLogixlysia`, `HttpError`, `isHttpErrorPayload`, `defineErrors`, `listErrors`, `resolveOptions`, `useLogger` | The plugin, the current request's logger, a logger outside the plugin, flushing before exit, structured HTTP errors and error catalogs, and option validation |
| `logixlysia/errors` | `HttpError`, `isHttpErrorPayload`, `defineErrors`, `listErrors` | The structured errors and error catalogs alone, without the plugin |
| `logixlysia/ai` | `aiMiddleware`, `aiTelemetry`, `mergeAIMetrics` | AI SDK middleware that records usage on the request's log, a telemetry integration for tool runs and embedding tokens, or a manual merge of the metrics |
| `logixlysia/otel` | `otelEnricher`, `injectTraceContext` | The active OpenTelemetry span's ids on every request, as an enricher or a call in `onRequest` |
| `logixlysia/enrichers` | `traceparentEnricher`, `userAgentEnricher`, `geoEnricher`, `sizeEnricher`, `deploymentEnricher` | Fields added to every request |
| `logixlysia/axiom` | `createAxiomTransport` | Axiom |
| `logixlysia/better-stack` | `createBetterStackTransport` | Better Stack |
| `logixlysia/clickhouse` | `createClickHouseTransport` | ClickHouse |
| `logixlysia/datadog` | `createDatadogTransport` | Datadog |
| `logixlysia/hyperdx` | `createHyperDXTransport` | HyperDX |
| `logixlysia/loki` | `createLokiTransport` | Grafana Loki |
| `logixlysia/otlp` | `createOtlpTransport` | Any OpenTelemetry backend over OTLP/HTTP |
| `logixlysia/posthog` | `createPostHogLogsTransport`, `createPostHogTransport` | PostHog Logs, or PostHog events |
| `logixlysia/sentry` | `createSentryTransport` | Sentry |
| `logixlysia/http` | `createHttpTransport`, `entryText` | The batching, retrying core of the adapters, for a backend of your own. `entryText` gives a record's one-line text: its message, or `METHOD /path` for an access line |
| `logixlysia/desertant` | `withRedaction` | Neural redaction in front of a transport |
| `logixlysia/testing` | `createMemoryTransport` | Records in memory, for asserting on logs in tests |

---

## 1. Installation and Basic Setup

To register Logixlysia in an Elysia application:

```typescript
import { Elysia } from 'elysia'
import { logixlysia } from 'logixlysia'

const app = new Elysia()
  .use(logixlysia()) // Register with default options
  .get('/', () => 'Hello Elysia')
  .listen(3000)
```

Create the plugin once and `.use()` that same instance in every module. If each module calls `logixlysia()` again, its routes are still logged with the request's ID, enrichers and sampling, but only the first instance's `onRequest` runs: a later instance writes its line when the handler returns rather than when a streamed body ends, `useLogger()` resolves to the first instance's logger, and `app.stop()` flushes only the first instance's transports.

---

## 2. Request-Scoped Logging

Logixlysia derives a `log` object (of type `RequestScopedLogger`) onto the Elysia request context. Always prefer using this request-scoped logger inside route handlers instead of importing global loggers, as it tracks timing, request paths, and request-specific context.

### Basic Logging in Route Handlers

```typescript
app.get('/user/:id', ({ params, log }) => {
  log.info('Fetching user', { userId: params.id })
  return { success: true }
})
```

### Merging Request Context

You can append custom fields to the current request's log using `log.mergeContext()`. These fields are automatically displayed as an easy-to-read tree structure underneath the main HTTP log line.

```typescript
app.get('/order/checkout', ({ log }) => {
  log.mergeContext({ cartId: 'cart-123', promoUsed: true })

  log.info('Cart validated') // Logs with cartId and promoUsed context
  return { status: 'processed' }
})
```

### Logging a Caught Error

`log.error` takes a message or whatever you caught. A value that is not a string is serialized like a thrown error, with its name, its `HttpError` fields, its cause and the errors an `AggregateError` holds.

```typescript
app.post('/pay', async ({ log }) => {
  try {
    await charge()
    return { success: true }
  } catch (err) {
    log.error(err, { step: 'payment' })
    return { success: false }
  }
})
```

A handler's own lines (`log.info`, `store.logger.info(request, …)`, `useLogger().info`) are written in addition to the request's final line: the access line, or the error line when the handler throws anything other than an Elysia `status()` result below `400`. They are written before the response exists, so they carry no status. The final line follows with the status the client got, the full `durationMs` and the response-phase enricher fields.

---

## 3. Configuration Options

Use the options object to configure presets, logging thresholds, filters, and formats:

```typescript
app.use(
  logixlysia({
    preset: 'prod', // Options: 'dev' | 'prod' | 'json'
    config: {
      showStartupMessage: true,
      startupMessageFormat: 'banner', // 'simple' | 'banner'
      logQueryParams: true, // Log URL query parameters

      // Request tracing and propagation
      requestId: {
        enabled: true,
        header: 'X-Request-Id' // Default tracing header
      },

      // Custom formatting and coloring
      consoleFormat: 'text', // 'json' prints one JSON line per record; the prod and json presets set it
      useColors: true,
      slowThreshold: 500, // Duration below this logs as green
      verySlowThreshold: 1000, // Duration at or above this logs as red
      showContextTree: true, // Show mergeContext properties as tree branches
      contextDepth: 2, // How deep to expand nested objects in the tree

      // Auto-redaction of PII and secrets (emails, IPs, card numbers, IBANs, JWTs, URL passwords, Bearer/Basic credentials, well-known API keys, PEM private keys)
      autoRedact: true,
      redactKeys: ['customerSsn'], // Extra key, header and query parameter names to mask, not paths; needs autoRedact: true
      redactPatterns: [/cust_[a-z0-9]+/], // Extra value shapes to mask; needs autoRedact: true

      // AsyncLocalStorage integration
      useAsyncLocalStorage: true,

      // File output and delivery
      logFilePath: './logs/app.log', // Turns the log file on; fileFormat and logRotation do nothing without it
      fileFormat: 'json', // 'text' (default) | 'json': one JSON object per line in the log file
      logRotation: { maxSize: '10m', maxFiles: '7d', compress: true }, // Rotate at 10 MB, keep 7 days, compress rotated files
      flushTimeoutMs: 5000 // Default; how long a flush of transports and the file sink may take (section 17)
    }
  })
)
```

---

## 4. AsyncLocalStorage Integration

If `useAsyncLocalStorage` is enabled in configuration, you can retrieve the request-scoped logger anywhere in your codebase (e.g. inside database services, controllers, or helper files) using `useLogger()`.

```typescript
import { useLogger } from 'logixlysia'

export const fetchFromDatabase = async (userId: string) => {
  const log = useLogger() // Fetches the logger for the current async execution context
  log.info('Querying database', { userId })

  // Database logic...
}
```

---

## 5. WebSocket Integration

`wrapWs` lives on the plugin instance and takes the route path first, then the hooks: `plugin.wrapWs(path, hooks)`. It logs open, message, and close itself, so hooks are optional: add them only to layer in your own behavior. Spread the result into `.ws()`'s second argument. The plugin's `store.logger` is its `Logger`, and `mergeContext` takes the WebSocket instance (or a key) as its first argument, matching the HTTP `store.logger` API. The hooks type the socket as the plugin's `WebSocketLike`, which does not declare `send`, so the example casts it to a local `ChatWs`.

```typescript
import { Elysia } from 'elysia'
import { logixlysia } from 'logixlysia'

const logger = logixlysia()

interface ChatWs {
  send(data: unknown): void
}

const app = new Elysia().use(logger).ws('/chat', {
  ...logger.wrapWs('/chat', {
    open(ws) {
      logger.store.logger.mergeContext(ws, { room: 'lobby' })
    },
    message(ws, message) {
      ;(ws as unknown as ChatWs).send(message)
    }
    // close is optional: wrapWs logs it automatically
  })
})
```

---

## 6. Code Standards and Constraints

When writing or modifying code relating to Logixlysia:

1. **Never use `any`** for context arguments. Leverage the `RequestScopedLogger` and `LogixlysiaContext` interfaces.
2. **Prefer explicit return types** for custom logging utilities and transport implementations.
3. **Empty Singleton Slots Constraint**: If writing middleware or plugins that extend Elysia context slots, avoid returning `Record<string, never>`. Use a dedicated empty interface like:
   ```typescript
   export interface EmptyElysiaSlot {
     readonly __logixlysiaEmpty?: never
   }
   ```
   to prevent context properties from narrowing to `never`.

---

## 7. Destinations

Each built-in destination is a factory imported from its own subpath, e.g. `logixlysia/axiom`. Pass the result to `config.transports`. Set `useTransportsOnly: true` to skip console and file output and ship only to transports. `config.onError` receives sink failures (`transport`, `file`, `rotation`, `enricher`, `sampling`, `shutdown`, `format`) instead of the rate-limited stderr fallback. Every record carries `request.route`, the route pattern Elysia matched such as `/users/:id`, when a route matched, so a backend can group by endpoint rather than by URL. On Elysia 2 a WebSocket upgrade has none, and before `2.0.0-rc.9` neither does a static route such as `/health`.

```typescript
import { logixlysia } from 'logixlysia'
import { createAxiomTransport } from 'logixlysia/axiom'

logixlysia({
  config: {
    transports: [createAxiomTransport()],
    useTransportsOnly: true,
    onError: ({ sink, error }) => {
      console.error(`${sink} failed`, error)
    }
  }
})
```

The available destinations: `logixlysia/axiom`, `logixlysia/better-stack`, `logixlysia/clickhouse`, `logixlysia/datadog`, `logixlysia/hyperdx`, `logixlysia/loki`, `logixlysia/otlp`, `logixlysia/posthog`, `logixlysia/sentry`.

`createOtlpTransport` and `createHyperDXTransport` take `semanticConventions: true` to also send OpenTelemetry semantic-convention names (`http.request.method`, `http.route`, `http.response.status_code`, `exception.*`, `gen_ai.*`) next to the usual attributes. Nothing is renamed, and the `gen_ai.*` names are still in development upstream.

`createSentryTransport({ issues: true })` also sends each server error as a Sentry error event, so it opens an Issue. Logs alone do not, and a 4xx never does.

`createClickHouseTransport({ asyncInsert: true })` uses ClickHouse's asynchronous inserts and still waits for the write by default, so failed inserts are reported; add `waitForAsyncInsert: false` to answer as soon as the data is queued, without that report.

`createOtlpTransport({ compression: 'gzip' })` gzips each request body and sends `Content-Encoding: gzip`; without the option it reads `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION`, then `OTEL_EXPORTER_OTLP_COMPRESSION`, and defaults to `'none'`.

`createDatadogTransport` keeps each log under Datadog's 1 MB limit: it drops the largest fields first, names them in `logixlysiaTrimmedFields`, cuts the message only when that is not enough, and reports the trim once through `onError`.

`createPostHogTransport` sends the value at `sessionIdField` (default `context.sessionId`) as the event's `$session_id`, and gives each event a `uuid` that PostHog de-duplicates on when a batch is retried.

`logixlysia/http` exports `createHttpTransport`, the batching, retrying core the built-in destinations share. For a backend that takes an HTTP POST, describe the request body and it gives you batching, retry with backoff, a bounded queue, `onDropped`, `flush` and `close`. A `log` you write yourself gets none of that.

```typescript
import { createHttpTransport, entryText } from 'logixlysia/http'

const elasticsearch = createHttpTransport({
  name: 'elasticsearch',
  url: 'http://elasticsearch:9200/logs/_bulk',
  headers: { 'Content-Type': 'application/x-ndjson' },
  options: { maxBatchSize: 100, onError: console.error },
  rejected: response => {
    const { items = [] } = response as {
      items?: { index?: { error?: unknown } }[]
    }
    return { count: items.filter(item => item.index?.error).length }
  },
  body: entries =>
    entries
      .map(entry =>
        [
          JSON.stringify({ index: {} }),
          JSON.stringify({
            ...entry.meta,
            level: entry.level,
            message: entryText(entry),
            '@timestamp': entry.timestamp.toISOString()
          })
        ].join('\n')
      )
      .join('\n') + '\n'
})
```

`rejected` receives the parsed JSON body of a successful response and returns how many entries the backend did not store. Elasticsearch answers `200` when single documents failed, so without the hook they are lost silently.

A built-in destination sends one request at a time. `maxConcurrentRequests` (`1` to `16`, default `1`) allows more in flight for a slow backend; batches can then arrive out of order.

When a send fails, the error leaves out what the backend answered. Set the environment variable `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS=1` while debugging to add the first 200 characters of the response body.

Set `minLevel` on any transport to send it only records at that level or louder. The levels, quietest first, are `DEBUG`, `INFO`, `WARNING` and `ERROR`.

```typescript
import { logixlysia } from 'logixlysia'
import { createAxiomTransport } from 'logixlysia/axiom'
import { createSentryTransport } from 'logixlysia/sentry'

logixlysia({
  config: {
    transports: [
      createSentryTransport({ minLevel: 'ERROR' }),
      createAxiomTransport()
    ]
  }
})
```

### Serverless delivery

Destinations send in batches, so a serverless function that freezes after its response loses the batch. On a platform other than Vercel, pass its `waitUntil` function as `config.waitUntil`. After each request or `runJob` job, the plugin flushes every transport and the file sink, bounded by `flushTimeoutMs`, and hands the promise to `waitUntil`, so the function stays alive until that request's logs are delivered. A `log.fork()` hands `waitUntil` its promise as soon as it starts. Leave it unset on a long-running server.

On Vercel, leave `waitUntil` unset too: the plugin finds the request's own by itself, while the function `@vercel/functions` exports reads the request's context when it is called, so the flush of a stream the client cut would be lost. The plugin looks it up when the request enters, and again when it hands the flush over only if it found none then. If Vercel has no context at either moment, the lines wait for a later flush and are lost if the function freezes for good before one. A `waitUntil` you pass takes precedence. See [`waitUntil`](https://logixlysia.vercel.app/docs/configuration#waituntil).

```typescript
import logixlysia from 'logixlysia'
import { createAxiomTransport } from 'logixlysia/axiom'

// Your platform's function. Not on Vercel: leave `waitUntil` unset there.
declare function waitUntil(promise: Promise<void>): void

logixlysia({ config: { transports: [createAxiomTransport()], waitUntil } })
```

---

## 8. Sampling

`config.sampling.head` keeps a percentage of records per level as they're emitted; levels left out keep everything. `config.sampling.tail` rescues head-dropped records for a request once its outcome is known, by status, duration, path glob, or a `keep` predicate. `keep` receives `durationMs`, `method`, `pathname`, `status`, the `error` a failed request recorded, and a copy of the request's `context` one level deep (nested objects are the request's own), and runs only when no other tail rule matched.

```typescript
logixlysia({
  config: {
    sampling: {
      head: { DEBUG: 1, INFO: 10 },
      tail: {
        status: 400,
        durationMs: 1000,
        paths: ['/checkout/**'],
        keep: ({ context }) => context.plan === 'enterprise'
      },
      maxBufferedPerRequest: 100 // default
    }
  }
})
```

Sampling is off unless at least one head rate is below `100`.

---

## 9. Enrichers

`config.enrichers` runs contributors on every request and merges their return value into the request context, reaching the console tree, file logs, and every transport. Each entry is an `Enricher` (with `request` and/or `response` phases) or a bare function treated as the request phase.

```typescript
import { logixlysia } from 'logixlysia'
import {
  deploymentEnricher,
  geoEnricher,
  traceparentEnricher,
  userAgentEnricher,
  sizeEnricher
} from 'logixlysia/enrichers'

logixlysia({
  config: {
    enrichers: [
      traceparentEnricher(),
      geoEnricher(),
      userAgentEnricher(),
      sizeEnricher(),
      deploymentEnricher(),
      request => ({ tenant: request.headers.get('x-tenant') })
    ]
  }
})
```

A custom enricher matches this shape:

```typescript
interface Enricher {
  request?: (request: Request) => Record<string, unknown> | undefined
  response?: (input: {
    request: Request
    status: number
    durationMs: number
    headers: Record<string, unknown>
  }) => Record<string, unknown> | undefined
}
```

---

## 10. Structured errors

Throw `HttpError` for failures that should carry context to both the log and the response. `code`, `why`, `fix`, and `link` are client-safe and appear in the response; `internal` is log-only diagnostics, never serialized.

```typescript
import { HttpError } from 'logixlysia'

throw new HttpError(402, 'Card declined', {
  code: 'PAYMENT_DECLINED',
  why: 'The issuing bank rejected the charge.',
  fix: 'Try a different card, or contact your bank.',
  link: 'https://docs.example.com/errors/payment-declined',
  internal: { gatewayCode: 'do_not_honor' }
})
```

A bare `new HttpError(404, 'Not found')` still responds with the plain message.

When a failure is thrown from more than one place, declare it once with `defineErrors`. Each entry becomes a factory that builds an `HttpError` with the code `prefix + key`; a function `message` makes the factory take typed params, and the call site may add only `cause` and `internal`.

```typescript
import { defineErrors } from 'logixlysia'

const PaymentErrors = defineErrors(
  {
    CARD_DECLINED: { message: 'Card declined', status: 402 },
    INSUFFICIENT_FUNDS: {
      message: (params: { required: number }) =>
        `This order needs ${params.required} credits`,
      status: 402
    }
  },
  { prefix: 'PAYMENT_' }
)

try {
  throw PaymentErrors.INSUFFICIENT_FUNDS({ required: 10 })
} catch (error) {
  if (PaymentErrors.CARD_DECLINED.is(error)) {
    // error is an HttpError with code 'PAYMENT_CARD_DECLINED'
  }
}
```

The `link` option gives every entry without its own `link` a docs URL: a string is used as it is, and a function `({ code, key }) => string` builds one per entry. An entry's `meta` (a readonly record) is on the factory and on each error it builds as `.meta`, typed from the definition, for your own code to read; it is never logged or sent to the client.

`listErrors(PaymentErrors)` returns each code with its status and client-facing fields as plain data, for a docs page.

`logixlysia/errors` exports `HttpError`, `isHttpErrorPayload`, `defineErrors` and `listErrors` without pulling in Elysia or pino; use it in shared or client code.

---

## 11. Typed fields

Supply a field type parameter to `logixlysia` and `useLogger` so `mergeContext` and `log.info(message, fields)` calls are checked against your app's context shape.

```typescript
import { Elysia } from 'elysia'
import { logixlysia, useLogger } from 'logixlysia'

interface CheckoutFields {
  cartId: string
  itemCount: number
}

const app = new Elysia().use(logixlysia<CheckoutFields>())

app.get('/checkout', ({ log }) => {
  log.mergeContext({ cartId: 'cart_9', itemCount: 3 }) // checked against CheckoutFields
})

// In a nested service layer:
const log = useLogger<CheckoutFields>()
```

`useLogger()` returns a request-scoped logger only with `useAsyncLocalStorage: true`; without it, it returns a logger that writes nothing. The first such call prints one warning to stderr naming the option, outside production only.

---

## 12. Neural redaction

`autoRedact` is a synchronous, pattern-based pass that runs on every record. `logixlysia/desertant` applies a neural PII model to records leaving the process, catching free-text PII that pattern matching misses. Wrap a transport with `withRedaction`:

```typescript
import { Redact } from '@desert-ant-labs/redact/native'
import { logixlysia } from 'logixlysia'
import { createAxiomTransport } from 'logixlysia/axiom'
import { withRedaction } from 'logixlysia/desertant'

const axiom = createAxiomTransport()

logixlysia({
  config: {
    autoRedact: true,
    transports: [withRedaction(axiom, Redact.load)]
  }
})
```

---

## 13. Tracing and AI usage

`logixlysia/otel` merges the active OpenTelemetry span's `trace_id`, `span_id`, `trace_flags` and `trace_sampled` into the request context. It needs `@opentelemetry/api` installed and an active span. Call it from `onRequest`, after the plugin:

```typescript
import { Elysia } from 'elysia'
import { logixlysia } from 'logixlysia'
import { injectTraceContext } from 'logixlysia/otel'

const app = new Elysia().use(logixlysia()).onRequest(({ request, store }) => {
  injectTraceContext(store.logger, request)
})
```

`logixlysia/ai` merges LLM usage under `ai` in the request context, so it appears on the request's access line:

```typescript
import { mergeAIMetrics } from 'logixlysia/ai'

app.post('/chat', ({ request, store }) => {
  mergeAIMetrics(store.logger, request, {
    model: 'claude-sonnet',
    inputTokens: 1200,
    outputTokens: 400,
    totalTokens: 1600
  })
  return { ok: true }
})
```

`aiMiddleware(log)` from `logixlysia/ai` records every AI SDK call on the request's line. `aiMiddleware(useLogger)` lets a model wrapped once at module level record each call on the request that made it (needs `useAsyncLocalStorage: true`). `ai.toolCalls` lists the tools the model asked for, one name per call, in order. `aiMiddleware(log, { prices })` also adds `ai.costUsd` from a table of US dollars per million tokens keyed by model id (`{ input, output, cacheRead?, cacheWrite? }`), each call at its own model's rate, summed per request. A model missing from the table adds nothing.

`aiTelemetry(log)`, passed as `telemetry: { integrations: [aiTelemetry(log)] }`, adds `ai.tools` (each tool that ran: `name`, `durationMs`, `ok`, and `error: { name, message }` when it threw) and `ai.embeddingTokens` (every `embed` and `embedMany` call). Neither raises `ai.calls`, and tool inputs and outputs are never recorded. It needs AI SDK 7: older majors name the telemetry hooks differently, so it records nothing there.

```typescript
import { gateway, generateText, wrapLanguageModel } from 'ai'
import { aiMiddleware, aiTelemetry } from 'logixlysia/ai'

const prices = {
  'anthropic/claude-sonnet-4.5': { input: 3, output: 15, cacheRead: 0.3 }
}

app.post('/summary', async ({ log }) => {
  const { text } = await generateText({
    model: wrapLanguageModel({
      model: gateway('anthropic/claude-sonnet-4.5'),
      middleware: aiMiddleware(log, { prices })
    }),
    prompt: 'Summarise this',
    telemetry: { integrations: [aiTelemetry(log)] }
  })
  return text
})
```

---

## 14. Choosing what is logged

`config.logFilter` chooses routes by pathname glob (`**` crosses `/`, `*` and `?` do not). `exclude` silences the routes it names, `include` logs only the routes it names, and `exclude` beats `include`. An excluded request writes nothing: no access line, no handler lines and no error line, even when it answers `500`.

```typescript
logixlysia({
  config: {
    logFilter: {
      include: ['/api/**'],
      exclude: ['/api/internal/**', '/health']
    }
  }
})
```

`logFilter.accessLine` hides only the access line of the paths it names. A handler's `log.*` lines still write. An error line is never hidden, and neither is an access line whose status is `400` or above. Every other access line follows the path rules. Use it for health checks whose failures should still be logged.

```typescript
logixlysia({
  config: {
    logFilter: {
      accessLine: { exclude: ['/health', '/metrics'] }
    }
  }
})
```

`log.discard()` (also on `useLogger()`) lets a handler hide its own request's final line at run time, by the same rule: an error line and a status of `400` or above are still written, and lines it already logged are kept. With `aot: false`, inside `group()` or `guard()`, or in a second module with its own plugin, the line is written when the handler returns, so a call from a generator body or a later hook has no effect.

---

## 15. Background jobs

`runJob` lives on the plugin instance: `plugin.runJob(name, fn)`. It runs `fn` outside a request and writes one final line for it the way a request gets its access line: through transports, the file sink and redaction, and subject to `logFilter.level` and sampling. The line is labelled `JOB` with the job name as its path, with status `200` when `fn` returns and `500` when it throws. A thrown error is logged and then rethrown. Inside `fn`, `useLogger()` returns the job's logger without `useAsyncLocalStorage`. A third argument `{ successLine: false }` writes no final line for a job that returns, so a job that runs often reports failures only, and `log.discard()` inside `fn` does the same for one run; a job that throws still gets its error line.

```typescript
import { flushLogixlysia, logixlysia } from 'logixlysia'
import type { Options } from 'logixlysia'

const options: Options = { config: { service: 'billing' } }
const logs = logixlysia(options)

await logs.runJob('nightly-sync', async log => {
  const rows = await loadRows()
  log.mergeContext({ rows: rows.length })
})

// A script exits as soon as the job returns; flush so batching transports send first.
await flushLogixlysia(options)
```

To give up on a backend that does not answer, pass `{ close: true, timeoutMs }`: the call returns within `timeoutMs`, and each adapter reports what it dropped through its `onDropped`.

From a handler, `log.fork(label, fn)` runs work the handler does not wait for as a job (`JOB /<label>`, one final line). Its lines carry `parentRequestId` when request ids are on, and `parentRequest` (`method`, `path` without the query) otherwise. Inside `fn`, `useLogger()` returns the fork's logger. The returned promise resolves once the fork's line is written and never rejects, so `void` it or `await` it. `config.waitUntil` is called as soon as the fork starts.

```typescript
app.post('/signup', ({ log }) => {
  void log.fork('welcome-email', async child => {
    await sendToService('welcome')
    child.mergeContext({ sent: true })
  })
  return 'ok'
})
```

---

## 16. Testing your logs

`logixlysia/testing` exports `createMemoryTransport`, a transport that keeps records in memory so a test can assert on what a route logged. Pass it in `config.transports`, with `useTransportsOnly: true` to keep the console quiet. In the example below, the request writes two records: the handler's line, then the access line with the final status and an empty `message`.

```typescript
import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from 'logixlysia'
import { createMemoryTransport } from 'logixlysia/testing'

test('logs the order id', async () => {
  const memory = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          showStartupMessage: false,
          transports: [memory],
          useTransportsOnly: true
        }
      })
    )
    .get('/orders/:id', ({ log, params }) => {
      log.info('order loaded', { orderId: params.id })
      return { id: params.id }
    })

  await app.handle(new Request('http://localhost/orders/42'))

  const line = memory.find(record => record.message === 'order loaded')
  expect(line?.context).toMatchObject({ orderId: '42' })
  expect(memory.last()).toMatchObject({
    method: 'GET',
    path: '/orders/42',
    route: '/orders/:id',
    status: 200
  })
})
```

Each record has `level`, `message`, `method`, `path` (no query string), `route` (the pattern Elysia matched, `undefined` when none did), `status`, `durationMs`, `requestId`, `context`, `error`, `meta` (everything the transport received) and `timestamp`.

A streamed response (`text/event-stream`, `application/x-ndjson`, the AI SDK's `x-vercel-ai-ui-message-stream` header, or a generator handler, never one with `content-encoding`) writes its access line when its body ends, so read the body with `await response.text()` before asserting on it. A handler's own `log.info` lines are written at once.

---

## 17. Shutdown and the flush timeout

On a long-running server, batching transports send on their interval, and when the app stops the plugin flushes every transport and the file sink, waiting at most `flushTimeoutMs` (default `5000`). `0` starts the flush but does not wait. A shutdown flush that runs out of time is reported through `config.onError` with `sink: 'shutdown'`.

With `waitUntil` (section 7, Serverless delivery), the same `flushTimeoutMs` bounds the flush after each request and each `runJob` job. The promise handed to `waitUntil` never rejects. With `flushTimeoutMs: 0` it settles at once, so the platform does not wait for delivery.

`flushLogixlysia(options)` is for processes that stop without Elysia's `onStop`: scripts, workers and custom signal handlers. Await it before the process exits, as in section 15.

The plugin installs no signal handler. `app.stop()` waits for every open request, and an open event stream or WebSocket keeps it from returning. This handler closes them with `app.stop(true)` after 3 s, waits at most 1 s for that because Bun 1.3 never answers it while a stream is open, and gives the flush 4 s, 8 s in all, below Docker's 10 s grace period:

```typescript
import { setTimeout as sleep } from 'node:timers/promises'
import { flushLogixlysia } from 'logixlysia'

process.once('SIGTERM', async () => {
  // An open stream or WebSocket keeps `stop()` waiting, so close it after 3 s.
  const closeOpen = async () => {
    await sleep(3000)
    // Bun 1.3 never answers this call while a stream is open.
    await Promise.race([app.stop(true), sleep(1000)])
  }
  await Promise.race([app.stop(), closeOpen()])
  await flushLogixlysia(options, { close: true, timeoutMs: 4000 })
  process.exit(0)
})
```
