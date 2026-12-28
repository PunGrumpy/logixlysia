<div align="center">
  <h1><code>🦊</code> Logixlysia</h1>
  <strong>Logixlysia is a logging library for ElysiaJS</strong>
  <img src="https://github.com/PunGrumpy/logixlysia/blob/main/apps/docs/public/opengraph-image.png?raw=true" alt="Logixlysia" width="100%" height="auto" />
</div>

## `📩` Installation

```bash
bun add logixlysia
```

Works with Elysia 1.4 and the Elysia 2 prereleases. To try Elysia 2, install it from its `rc` tag (`bun add elysia@rc`). On Elysia 2 the plugin's types still describe Elysia 1.4: `log` and `store` work at run time but are not part of a handler's context type, so TypeScript reports `Property 'log' does not exist` on the example below. See [what changes on Elysia 2](https://logixlysia.vercel.app/docs/usage#elysia-2-beta).

On Elysia `2.0.0-rc.5` and later, a WebSocket route needs Bun 1.4.4 or newer. On an older Bun the upgrade request answers 500 and the socket never opens, with or without Logixlysia.

## `📝` Usage

Add the plugin, then log from a handler with `log`. Fields you add with `log.mergeContext` land on that request's access line.

```ts
import { Elysia } from 'elysia'
import logixlysia from 'logixlysia'

new Elysia()
  .use(logixlysia())
  .get('/users/:id', ({ log, params }) => {
    log.mergeContext({ userId: params.id })
    return { id: params.id }
  })
  .listen(3000)
```

On Node.js, install `@elysiajs/node` and create the app with `new Elysia({ adapter: node() })`.

`GET /users/42` prints this when the output is piped or colors are off:

```
2026-11-12T05:54:29.847Z INFO  GET     /users/42 200 1ms
  └─ userId  42
```

### Configuration

```ts
import { Elysia } from 'elysia'
import logixlysia from 'logixlysia' // or import { logixlysia } from 'logixlysia'

const app = new Elysia({
  name: 'Elysia with Logixlysia'
})
  .use(
    logixlysia({
      config: {
        service: 'api-server',
        showStartupMessage: true,
        startupMessageFormat: 'banner',
        showContextTree: true,
        contextDepth: 2,
        slowThreshold: 500,
        verySlowThreshold: 1000,
        timestamp: {
          translateTime: 'yyyy-mm-dd HH:MM:ss.SSS'
        }
      }
    })
  )
  .get('/', () => {
    return { message: 'Welcome to Basic Elysia with Logixlysia' }
  })

app.listen(3000)
```

#### Choosing which routes are logged

`logFilter` takes path globs, so health checks and static assets stay out of your logs. A request whose pathname matches `exclude`, or misses a non-empty `include`, writes nothing: no access line, no `log.*` lines from its handler, no error line, no WebSocket lines. `exclude` wins over `include`. `**` crosses `/`; `*` and `?` do not.

```ts
logixlysia({
  config: {
    logFilter: {
      include: ['/api/**'],
      exclude: ['/api/internal/**']
    }
  }
})
```

## `🧪` Testing

Assert on what a route logs with the in-memory transport from `logixlysia/testing`:

```ts
import { Elysia } from 'elysia'
import logixlysia from 'logixlysia'
import { createMemoryTransport } from 'logixlysia/testing'

const memory = createMemoryTransport()
const app = new Elysia()
  .use(
    logixlysia({ config: { transports: [memory], useTransportsOnly: true } })
  )
  .get('/orders/:id', ({ log, params }) => {
    log.info('order loaded', { orderId: params.id })
    return { id: params.id }
  })

await app.handle(new Request('http://localhost/orders/42'))

memory.last() // { level, message, method, path, route, status, durationMs, requestId, context, error, meta, timestamp }
await memory.waitFor(record => record.message === 'order loaded')
```

## `✨` Features

- **Request context**: accumulate fields with `mergeContext` into a context tree. [Docs](https://logixlysia.vercel.app/docs/features/request-context)
- **Matched route**: a record of a routed request carries `request.route`, the pattern Elysia matched such as `/users/:id`, so a backend can group by endpoint. [Docs](https://logixlysia.vercel.app/docs/features/transports#basic-transport)
- **Presets**: `dev`, `prod`, and `json` output. [Docs](https://logixlysia.vercel.app/docs/features/presets)
- **File logging**: writes to disk, rotates by size or age, and keeps rotated files by count or age. [Docs](https://logixlysia.vercel.app/docs/features/file-logging)
- **Adapters**: nine built-in destinations, Axiom, Better Stack, ClickHouse, Datadog, HyperDX, Loki, OTLP, PostHog, and Sentry. [Docs](https://logixlysia.vercel.app/docs/adapters/overview)
- **Serverless**: `waitUntil` keeps a function alive until each request's logs are delivered, and on Vercel the plugin finds it by itself. [Docs](https://logixlysia.vercel.app/docs/configuration#waituntil)
- **Docker**: log to stdout, flush on stop, and keep logs within a size limit. [Docs](https://logixlysia.vercel.app/docs/features/docker)
- **Sampling**: head and tail sampling controls log volume. [Docs](https://logixlysia.vercel.app/docs/features/sampling)
- **Discard**: `log.discard()` drops the access line of a request whose handler found nothing worth keeping. [Docs](https://logixlysia.vercel.app/docs/features/filtering#dropping-one-requests-line)
- **Enrichers**: add trace, user agent, geo, size, and deployment fields to every request. [Docs](https://logixlysia.vercel.app/docs/features/enrichers)
- **Redaction**: `autoRedact` masks values by key name, such as `password` and `token`, and PII and secrets by pattern, such as emails and API keys; `logixlysia/desertant` adds neural redaction. [Config docs](https://logixlysia.vercel.app/docs/configuration#autoredact), [Neural redaction docs](https://logixlysia.vercel.app/docs/integrations/desertant)
- **Structured errors**: `HttpError` carries `why`, `fix`, and `link`. [Docs](https://logixlysia.vercel.app/docs/api-reference)
- **Error catalog**: `defineErrors` declares each error's status, `why`, `fix`, and `link` once, for any route to throw. [Docs](https://logixlysia.vercel.app/docs/api-reference#defineerrors)
- **Background jobs**: `runJob` logs work outside a request, and `log.fork()` runs work a handler does not wait for with its lines linked to the request. [Docs](https://logixlysia.vercel.app/docs/features/background-jobs)
- **Request IDs**: read from the incoming request or generated, when `requestId` is on (the `prod` preset turns it on). [Docs](https://logixlysia.vercel.app/docs/features/request-id)
- **OpenTelemetry**: trace correlation on the access log. [Docs](https://logixlysia.vercel.app/docs/integrations/otel)
- **AI usage**: token counts and timings from AI SDK calls, plus each tool's duration and outcome and embedding tokens, on the request's log. [Docs](https://logixlysia.vercel.app/docs/integrations/ai)
- **AI cost**: pass a price table and each AI line also carries `costUsd`. [Docs](https://logixlysia.vercel.app/docs/integrations/ai#cost)
- **Testing**: `logixlysia/testing` keeps typed, redacted records in memory so a test can assert on what a route logged. [Docs](https://logixlysia.vercel.app/docs/features/testing)
- **WebSocket logging**: lifecycle logs via `wrapWs`. [Docs](https://logixlysia.vercel.app/docs/features/websocket)

## `📚` Documentation

Check out the [website](https://logixlysia.vercel.app) for more detailed documentation and examples.

Using a coding agent? The repo ships an [agent skill](https://github.com/PunGrumpy/logixlysia/blob/main/skills/logixlysia/SKILL.md) with the API and conventions.

## `📄` License

Licensed under the [MIT License](LICENSE).
