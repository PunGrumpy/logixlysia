# Plan 254: Records carry the route pattern Elysia matched, as `request.route`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- packages/logixlysia/src/index.ts packages/logixlysia/src/logger/emit.ts packages/logixlysia/src/logger/create-logger.ts packages/logixlysia/src/output/index.ts packages/logixlysia/src/output/json-line.ts packages/logixlysia/__tests__/plugin/json-console.test.ts packages/logixlysia/__tests__/output/file-format-json.test.ts packages/logixlysia/__tests__/plugin/record-own-fields.test.ts apps/docs/content/features/transports.mdx apps/docs/content/adapters/overview.mdx` Plans 252 and 253 (`log.discard()`, `log.fork()`) change `src/index.ts`; those differences are expected. Anything else that does not match the excerpts below is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: plans/253-log-fork-links-background-work-to-its-request.md (same file, `src/index.ts`; no functional dependency)
- **Category**: direction
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

Every record a transport receives carries `request.method` and `request.url`, but not the route that handled the request. In a log backend, `GET /users/42`, `GET /users/43` and every other user id are different values, so "p95 latency per endpoint" or "errors per route" needs a regex over URLs that each team writes by hand. Elysia already knows the matched pattern (`/users/:id`) for every routed request. The reference library puts the matched route on its request events; users moving from it, and anyone grouping by endpoint, expect it.

After this plan, `meta.request.route` is set on transport records, and on JSON console and JSON file lines, whenever Elysia matched a route: `{ method: 'GET', url: 'http://localhost/users/42', route: '/users/:id' }`. It is absent for a 404, a job, a socket line, and anything else without a matched route. Text lines do not change. There is no new option.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`. Line numbers are at `8d8c7fa`, before plans 252 and 253; in `src/index.ts` they move by some lines after those. Find each symbol by name.

**Where Elysia exposes the route.** The Elysia context has `route: string` (`node_modules/elysia/dist/context.d.ts:56`). A probe at `8d8c7fa` (Elysia 1.4.32) with global `derive`, `onError` and `onAfterResponse` hooks printed what each hook saw (columns: layout, path, status, hooks):

```
aot /users/42            200 derive=/users/:id afterResponse=/users/:id
aot /body                400 onError=/body afterResponse=/body
aot /guarded             500 derive=/guarded onError=/guarded afterResponse=/guarded
aot /files/a/b           200 derive=/files/* afterResponse=/files/*
aot /                    200 derive=/ afterResponse=/
aot /nope                404 onError=undefined afterResponse=undefined
aot:false /users/42      200 derive=/users/:id afterResponse=/users/:id
aot:false /body          500 onError=undefined afterResponse=undefined
aot:false /guarded       500 derive=/guarded onError=/guarded afterResponse=/guarded
group /g/users/42        200 derive=/g/users/:id afterResponse=/g/users/:id
group /g/body            400 onError=/g/body
group /g/nope            404
```

`/body` is a `POST` with a `t.Object` body schema sent invalid JSON: the body fails to parse, so `derive` never runs, but `onError` has the route (except with `aot: false`, where Elysia reports none). `/guarded` throws in `beforeHandle`. So the route must be recorded in a `derive` **and** in `onError`. A 404 has no route (`undefined`, sometimes `null`).

**The plugin's derives and error hook**, `src/index.ts:1014-1024` and `1065-1087`:

```ts
    .use(
      new Elysia({ name: 'Logixlysia/log' })
        .derive(({ request }) => ({ log: getRequestScopedLogger(request) }))
        .as('global')
    )
    .derive(({ request, set }) => {
      const record = openRecord(request)
      record.setHeaders ??= set.headers
      openRequestScope(request, record, set.headers)
      return { log: getRequestScopedLogger(request) }
    })
```

```ts
    .onError(({ request, error, set }) => {
      const record = openRecord(request)
      record.error = error
      if (record.seenByWrap) {
        return
      }
      // ...
```

The `Logixlysia/log` derive is global: it runs for every route of the app, including an app that mounts the plugin through a setup plugin, and in a `group()` or `guard()`. The per-module derive is scoped to the instance's parent. Several plugin instances can serve one request, so per-request state they share lives in module-level `WeakMap`s keyed by the `Request` (`requestStarts`, `src/index.ts:103`; `lineOwners`, `src/index.ts:110`).

**Where every record is built.** `writeRecord` in `src/logger/emit.ts:160-236`. With `autoRedact` on it builds a redacted copy of the request and hands only the copy to the sinks:

```ts
// src/logger/emit.ts:173-188
  const redactRules =
    config?.autoRedact === true
      ? { keys: config.redactKeys, patterns: config.redactPatterns }
      : undefined
  const logData = redactRules
    ? redact(dataWithContext, redactRules)
    : dataWithContext
  const logRequest = redactRules ? redactRequest(request, redactRules) : request

  const precomputed = computePrecomputedLogParts(
    store,
    logRequest,
    sinks.needsUrlParts,
    durationOverride,
    loggedAt
  )
```

`redactRequest` (`src/utils/redact.ts:1244-1257`) returns a **new object** `{ headers, method, url }`, so anything keyed by the original `Request` cannot be looked up from `logRequest`. `precomputed` is then passed to `logToTransports`, `logToFile` and `formatJsonLine` (lines 190-233). Buffered records that tail sampling replays later go through `writeRecord` again with the same original `request` (`src/logger/emit.ts:272`).

`PrecomputedLogParts` (`src/logger/create-logger.ts:708-714`, internal, not exported from the package):

```ts
export interface PrecomputedLogParts {
  durationMs: number
  pathname: string
  search: string
  /** When the record was logged; a line builder reads the clock without it. */
  time?: Date
}
```

**The record shape.** `toRecordMeta` in `src/output/index.ts:80-110` builds the `meta` every transport receives; `formatJsonLine` (`src/output/json-line.ts:28-66`) calls it for JSON console lines, and `logToFile` (`src/output/file.ts:65-76`) uses `formatJsonLine` when `fileFormat` is `'json'`:

```ts
// src/output/index.ts:86-93
  // The record's request wins over a `request` key in the data.
  const { request: _dataRequest, ...ownData } = data
  const recordRequest = {
    method: request.method,
    url: options.config?.logQueryParams
      ? request.url
      : withoutQuery(request.url)
  }
```

Text lines (`formatTextLine`, `src/output/file.ts:51-63` and the console text path) do not read `toRecordMeta`, so they stay unchanged with no extra work.

**Jobs and sockets.** `runJob`, `log.fork` and socket lines use `syntheticRequest(...)` (`src/utils/synthetic-request.ts`; sockets in `src/websocket/wrap-ws.ts:56-61`). Elysia never routes those requests, so they get no route without any special case.

**Redaction of the route.** A route is a pattern the developer wrote, not request data. A probe at `8d8c7fa` ran typical patterns through this library's string redaction and every one came back unchanged: `/users/:id`, `/files/*`, `/v1/orders/:orderId/items/:itemId`, `/auth/callback`, `/`, `/token/:token`, `/g/users/:id`, `/admin@corp/:x`. A route can still hold a secret written into the source (a webhook path with a token in it), so with `autoRedact` on the route goes through `redactString(route, rules.patterns)` (`src/utils/redact.ts:638`), the same call `redactRequest` uses for the method.

**Each transport and the new key.** None has a fixed schema the key breaks; each is listed so a reviewer can check:

| Transport | How `meta` is sent | What `request.route` becomes |
| --- | --- | --- |
| OTLP, HyperDX (`src/otlp.ts`, `src/hyperdx.ts`, via `src/adapters/otlp-core.ts:133` `flattenMeta`) | flat attributes | a new string attribute `request.route` |
| Sentry (`src/sentry.ts:162-193`) | flat typed attributes via `flattenMeta` | a new string attribute; counts toward the entry's attributes like `request.url` |
| ClickHouse (`src/clickhouse.ts`) | columns `timestamp`, `level`, `message`, and `attributes Map(String, String)` from `flattenMeta` | a new map key `request.route`; no column or table change |
| Loki (`src/loki.ts:125-135`) | stream labels are fixed (`options.labels`, `level`, `service_name`); the line is JSON of `meta` | inside the line only; no new label, no cardinality change |
| Datadog (`src/datadog.ts:113-136`) | `...entry.meta` spread; reserved keys `ddsource`, `message`, `service`, `status`, `timestamp` | nested `request.route`; searchable as `@request.route` |
| PostHog (`src/posthog.ts:115-116`) | events: `properties: flattenMeta(meta)`; logs mode: OTLP attributes | a new property / attribute `request.route` |
| Axiom (`src/axiom.ts:161`), Better Stack (`src/better-stack.ts:63`), HTTP (`src/http.ts`) | `...entry.meta` / JSON body | nested `request.route` |
| `withRedaction` (`src/desertant.ts`) | walks every string in `meta` and calls the model once per non-empty string | one more model call per record that has a route |
| Memory transport (`src/testing.ts:28-50, 125-153`) | `MemoryRecord` exposes `method` and `path` from `meta.request` | unchanged; `record.meta.request.route` is readable |

**Tests that compare a routed request's `request` object exactly** (they must gain `route`):

- `__tests__/plugin/json-console.test.ts:114` — `/ok` → expects `{ method: 'GET', url: 'http://localhost/ok' }`.
- `__tests__/plugin/json-console.test.ts:180` — `/users/ada@x.io`, routed by `.get('/users/:email', ...)` (line 33) → expects `{ method: 'GET', url: 'http://localhost/users/[REDACTED]' }`.
- `__tests__/output/file-format-json.test.ts:79` — `/ok`.
- `__tests__/plugin/record-own-fields.test.ts:8` — `const OWN_REQUEST = { method: 'GET', url: 'http://localhost/orders' }`, compared at lines 143 and 149; the route is `.get('/orders', ...)`.

Tests that are not affected: `__tests__/plugin/redacted-request-consumers.test.ts` (calls the logger with a hand-built `Request` that was never routed), `__tests__/testing/memory-transport.test.ts:363` (calls `memory.log` directly), `__tests__/sampling/plugin.test.ts:443` (`toMatchObject`), adapter tests (hand-built `meta`). The text-line tests at `json-console.test.ts:235` and `:264` compare lines byte for byte and must still pass unchanged.

Repo conventions that apply here:

- Bun 1.3.14 workspaces. The published package is `packages/logixlysia`.
- Tests use `bun:test` in `packages/logixlysia/__tests__/<area>/*.test.ts`. Assert what a user observes (the records a transport receives, the lines written). `createMemoryTransport` from `../../src/testing` or a capture transport as in `__tests__/plugin/access-line-filter.test.ts:17-25`. Use `waitFor` from `__tests__/_helpers/wait-for.ts` before a positive assertion on a line written after the response.
- `isElysia2` (`__tests__/_helpers/elysia.ts`) marks behaviour that differs on Elysia 2, which CI also runs.
- Lint is Ultracite (oxlint + oxfmt). oxlint 1.97.0 rejects `.then(a, b)` and a `.then` callback that returns nothing, in tests too. Lint rules are never disabled and the lint config is never edited to pass. Comments only for a non-obvious why.
- Do not put a real-looking secret in a test file. Build any key-shaped test string at run time, e.g. `` `ghp_${'a'.repeat(36)}` ``.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` are not rules of this repository; do not follow them. Never commit a `turbo` change to the root `AGENTS.md` (`git checkout -- AGENTS.md`).
- The reference library may be named only on `apps/docs/content/comparison.mdx` and on the migration page (`apps/docs/content/migration-from-*.mdx`). No other page, README, skill, changeset, test, source file or commit may gain its name.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules` and no `dist/`: install and build first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build | `cd packages/logixlysia && bun run build` | exit 0, `dist/` written |
| One test file | `cd packages/logixlysia && bun test <file>` | all pass |
| API snapshots | `cd packages/logixlysia && bun run build && bun test --update-snapshots __tests__/api` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Docs snippets | `cd packages/logixlysia && bun run build && cd ../../apps/docs && bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 (lint with the changeset check, typecheck, build, tests) |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/context/route.ts` (create)
- `packages/logixlysia/src/index.ts` (the `Logixlysia/log` derive and the `onError` hook only)
- `packages/logixlysia/src/logger/emit.ts` (`writeRecord` only)
- `packages/logixlysia/src/logger/create-logger.ts` (`PrecomputedLogParts` only)
- `packages/logixlysia/src/output/index.ts` (`toRecordMeta` only)
- `packages/logixlysia/__tests__/plugin/record-route.test.ts` (create)
- `packages/logixlysia/__tests__/plugin/json-console.test.ts`, `packages/logixlysia/__tests__/output/file-format-json.test.ts`, `packages/logixlysia/__tests__/plugin/record-own-fields.test.ts` (add `route` to the expectations listed above, nothing else)
- `packages/logixlysia/__tests__/api/__snapshots__/*` (only if a snapshot test fails, see Step 6)
- `apps/docs/content/features/transports.mdx` (line 61), `apps/docs/content/adapters/overview.mdx` (line 189), `apps/docs/content/features/file-logging.mdx` (lines 53-55), `apps/docs/content/features/presets.mdx` (line 36), `apps/docs/content/examples.mdx` (line 236)
- `skills/logixlysia/SKILL.md` (one sentence in "## 7. Destinations")
- `.changeset/record-route.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- Any adapter source file. None needs a change (see the table). Mapping `request.route` to a backend's own route attribute (for example an OpenTelemetry `http.route`) belongs to the plan that owns that adapter's attribute names; do not add it here.
- The adapter docs pages (`apps/docs/content/adapters/*.mdx` other than `overview.mdx`). Their attribute tables list examples, not every key; other plans in this pass edit some of them.
- `MemoryRecord` in `src/testing.ts`: adding a `route` field there is a possible follow-up.
- Text line formats, `logFormat` tokens, `sampling.tail` predicates (they keep `pathname`), `logFilter` (path globs stay on the URL path).
- A new config option. The key is always on when Elysia reports a route.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config files.

## Git workflow

- Branch `improve/p18b-254-record-route` created from `origin/main` (`git switch -c improve/p18b-254-record-route origin/main`) once plan 253 has merged. Check: `git show origin/main:packages/logixlysia/src/types/logger.ts | grep -c "fork"` prints at least `1`. If it prints `0` and your dispatcher did not name the plan-253 branch as your base, STOP. If the dispatcher named that branch, create your branch from it instead.
- Conventional Commits, one commit per logical unit, and NO attribution trailers of any kind (no `Co-Authored-By`, no "Generated with" line). Example subject from this repo: `feat(datadog): send trace and span ids at the top level`. Lower-case after the colon; the body, in plain prose wrapped at 72 columns, says why.
- No mention of AI, agents, assistants, plans or plan numbers in any commit, file or changeset.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- The executor does not push and does not open a pull request; the advisor does. The executor does not edit `plans/`.

## Steps

### Step 1: Write the failing tests

Create `__tests__/plugin/record-route.test.ts`. Use `createMemoryTransport()` and a plugin config with `disableFileLogging: true`, `disableInternalLogger: true`, `transports: [memory]`. Read records' `meta.request`. For "absent" assertions use `expect(Object.keys(request)).toEqual(['method', 'url'])`, so a `route: undefined` key also fails.

1. `an access line carries the matched route` — `.get('/users/:id', () => 'ok')`, `GET /users/42`. Expect `meta.request` to equal `{ method: 'GET', url: 'http://localhost/users/42', route: '/users/:id' }`.
2. `a line the handler writes carries the route` — the handler calls `log.info('loaded')`. The `loaded` record has `request.route === '/users/:id'`.
3. `a wildcard route is reported as written` — `.get('/files/*', ...)`, `GET /files/a/b` → `route: '/files/*'`.
4. `a route in a group carries the group prefix` — `.group('/v1', g => g.get('/items/:id', ...))`, `GET /v1/items/7` → `route: '/v1/items/:id'`.
5. `an error line carries the route` — `.get('/boom/:id', () => { throw new Error('boom') })` → the `ERROR` record has `route: '/boom/:id'`.
6. `a body that fails to parse still carries the route` — `.post('/body', ({ body }) => body, { body: t.Object({ n: t.Number() }) })` (import `t` from `elysia`), `POST /body` with header `content-type: application/json` and body `{bad`. Expect a record with status 400 and `route: '/body'`.
7. `a 404 has no route` — `GET /nope` on the same app → the record's `request` has only `method` and `url`.
8. `a job has no route` — `await plugin.runJob('nightly', () => {})` → the record's `request` has only `method` and `url`.
9. `the route survives autoRedact` — `autoRedact: true`, `.get('/users/:email', ...)`, `GET /users/ada@x.io`. Expect `url` to be `http://localhost/users/[REDACTED]` and `route` to be `/users/:email`.
10. `autoRedact masks a key written into a route` — `autoRedact: true`; `const key = \`ghp_${'a'.repeat(36)}\``; `.get(\`/hooks/${key}\`, () => 'ok')`, request that path. Expect `JSON.stringify(record.meta)` not to contain `key`.
11. `a buffered line replayed by tail sampling keeps its route` — `sampling: { head: { INFO: 0 }, tail: { status: 500 } }`; `.get('/fail/:id', ({ log }) => { log.info('step'); throw new Error('x') })`. Expect the replayed `step` record to have `route: '/fail/:id'`.
12. Hook-path layouts, as a `test.each`: `aot: false` (`new Elysia({ aot: false })`), the plugin inside `group('/g', ...)`, the plugin inside `guard({}, ...)`, and the plugin of a second sibling module (`new Elysia().use(new Elysia().use(logixlysia(cfg)).get('/u', () => 'u')).use(new Elysia().use(logixlysia(cfg)).get('/users/:id', ...))`, both sharing the transport). Each: `GET .../users/42` → `route` is the pattern with its prefix (`/users/:id`, or `/g/users/:id` in the group).
13. `a text console line does not show the route` — plugin without `disableInternalLogger` and with the default text format, `spyConsole` from `__tests__/_helpers/console.ts` (restore in `finally`). The printed line for `GET /users/42` does not contain `:id`.

Also change the three existing test files (only these expectations):

- `__tests__/plugin/json-console.test.ts:114`: add `route: '/ok'`. `:180`: add `route: '/users/:email'`.
- `__tests__/output/file-format-json.test.ts:79`: add `route: '/ok'`.
- `__tests__/plugin/record-own-fields.test.ts:8`: `OWN_REQUEST` gains `route: '/orders'`.

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin/record-route.test.ts __tests__/plugin/json-console.test.ts __tests__/output/file-format-json.test.ts __tests__/plugin/record-own-fields.test.ts` → the tests that expect a route fail (tests 1-6, 9, 11, 12 and the four changed expectations); tests 7, 8, 10 and 13 pass. Report what you saw.

### Step 2: A shared route map

Create `src/context/route.ts`:

```ts
/**
 * The route pattern Elysia matched for a request, shared by every plugin
 * instance. Read when a record is built, from the request itself, because a
 * redacted copy of the request is a different object.
 */
const routes = new WeakMap<object, string>()

export const rememberRoute = (request: Request, route: unknown): void => {
  if (typeof route === 'string' && route.length > 0) {
    routes.set(request, route)
  }
}

export const routeOf = (request: object): string | undefined =>
  routes.get(request)
```

**Verify**: `bun run typecheck` → exit 0.

### Step 3: Record the route

In `src/index.ts`, import `rememberRoute` from `./context/route`, then:

1. In the `Logixlysia/log` global derive: `.derive(({ request, route }) => { rememberRoute(request, route); return { log: getRequestScopedLogger(request) } })`.
2. In `.onError(({ request, error, set }) => {`: add `route` to the destructured context and call `rememberRoute(request, route)` as the first statement, before `openRecord` and before the `seenByWrap` return (the wrap path writes the line later and needs the route too).

Leave the per-module derive unchanged; the global one already covers every layout the probe tested.

**Verify**: `bun run typecheck` → exit 0. If TypeScript says `route` does not exist on the derive or error context, STOP.

### Step 4: Carry it into the record

1. `src/logger/create-logger.ts`, `PrecomputedLogParts`: add

   ```ts
   /** The route pattern Elysia matched; absent when no route matched. */
   route?: string
   ```

2. `src/logger/emit.ts`, `writeRecord`: after `precomputed` is computed, read the route from the original `request` (not `logRequest`), redact it when redaction is on, and set it only when there is one:

   ```ts
   const route = routeOf(request)
   if (route !== undefined) {
     precomputed.route = redactRules
       ? redactString(route, redactRules.patterns)
       : route
   }
   ```

   Import `routeOf` from `../context/route` and `redactString` from `../utils/redact` (the module `redact` and `redactRequest` already come from; extend that import).
3. `src/output/index.ts`, `toRecordMeta`: build `recordRequest` with `method` and `url` as now, then add `route` last, only when `precomputed.route` is defined, so the key order is `method`, `url`, `route` and a request without a route has no `route` key at all. Type `recordRequest` so the conditional assignment typechecks (for example `const recordRequest: { method: string; route?: string; url: string } = { ... }`).

**Verify**: `bun run typecheck` → exit 0. `cd packages/logixlysia && bun test __tests__/plugin/record-route.test.ts __tests__/plugin/json-console.test.ts __tests__/output/file-format-json.test.ts __tests__/plugin/record-own-fields.test.ts` → all pass.

### Step 5: Nothing else moved

**Verify**: `cd packages/logixlysia && bun run build && bun test` → 0 fail. If a test outside the four files fails because it compares a routed request's whole `request` object, it may gain `route` the same way (and you list it in your report); any other failure is a STOP.

Commit: `feat(output): add the matched route to records as request.route` (source and tests).

### Step 6: API snapshots

No runtime export changes (`route.ts` is internal and must not be re-exported from `src/index.ts`). Another change in flight may add a snapshot of the names in `dist/*.d.ts`; it may or may not have merged.

Run `cd packages/logixlysia && bun run build && bun test __tests__/api`. If a snapshot test fails, run `bun test --update-snapshots __tests__/api` and `git diff -- __tests__/api/__snapshots__`. The only names the diff may add are `route`, `rememberRoute` and `routeOf`; nothing may be removed. Any other name: STOP.

**Verify**: `cd packages/logixlysia && bun test __tests__/api` → 0 fail.

### Step 7: Docs, skill and changeset

- `apps/docs/content/features/transports.mdx:61`: change "`meta` always carries `request.method`, `request.url` and `durationMs`" so it also says that `request.route`, the route pattern Elysia matched (such as `/users/:id`), is there when a route matched, and is absent for a 404, a job and a socket line.
- `apps/docs/content/adapters/overview.mdx:189`: add "the matched route pattern" to the list of what each log carries, and `request.route` to the dot-notation examples.
- JSON example lines: `features/file-logging.mdx:53-55` (the routes are `/api/users`), `examples.mdx:236` (route `/hello`) and `features/presets.mdx:36`: add `"route":"<pattern>"` after `"url"` inside `"request"`. Take each pattern from the route the page's own code defines; if the page shows no route for a line, leave that line unchanged and say so in your report.
- `skills/logixlysia/SKILL.md`, "## 7. Destinations" (line 186): one sentence that records carry `request.route` when a route matched, useful to group by endpoint.
- Create `.changeset/record-route.md`:

  ```md
  ---
  'logixlysia': minor
  ---

  Transport records, JSON console lines and JSON file lines now carry `request.route`, the route pattern Elysia matched (for example `/users/:id`), so a log backend can group requests by endpoint instead of by URL. Text lines are unchanged, and a request that matched no route, such as a 404, has no `route`.
  ```

**Verify**: `cd packages/logixlysia && bun run build && cd ../../apps/docs && bun run typecheck` → exit 0. The reference library's name is the part of the migration page's file name after `migration-from-`: `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main -- . | grep -i "$NAME"` → prints nothing.

Commit: `docs: document request.route on records` (docs, skill, changeset). If `bun run lint` asks for the changeset in the first commit, move it there instead.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- The 13 tests in Step 1 (test 12 runs on four layouts), in `__tests__/plugin/record-route.test.ts`, modelled on `__tests__/plugin/access-line-filter.test.ts` and `__tests__/plugin/multiple-instances.test.ts` (sibling modules).
- The four changed expectations cover the JSON console line, the JSON file line, and a line written with `store.logger.log(request, ...)`.
- The byte-for-byte text-line tests in `__tests__/plugin/json-console.test.ts` prove text lines are unchanged.
- Adapter tests use hand-built `meta` and are unaffected; the table in "Current state" is the per-adapter review.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `test -f packages/logixlysia/src/context/route.ts`
- [ ] `grep -c "rememberRoute(request, route)" packages/logixlysia/src/index.ts` prints `2`
- [ ] `grep -n "routeOf(request)" packages/logixlysia/src/logger/emit.ts` prints one line
- [ ] `grep -n "rememberRoute\|routeOf" packages/logixlysia/src/index.ts | grep -c export` prints `0`
- [ ] `cd packages/logixlysia && bun test __tests__/plugin/record-route.test.ts` reports 0 fail and at least 16 pass
- [ ] `.changeset/record-route.md` exists with `'logixlysia': minor`
- [ ] `cd apps/docs && bun run typecheck` exits 0 (after a build)
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files (plus any extra test file listed in your report under Step 5)
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts beyond plans 252 and 253 (the code has drifted).
- Plan 253 is not on your base (see Git workflow).
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to require touching an adapter or any other file outside the in-scope list.
- TypeScript reports no `route` on Elysia's derive or error context.
- Test 6 has no route on the default `aot` setting (the probe saw it in `onError`), or test 12 fails on one layout. Report the layout and the record.
- Test 9 shows the route redacted, or test 10 shows the key in clear text. Report the route and the record; do not special-case either.
- A text-line test in `json-console.test.ts` fails: text lines must not change.
- A test outside the four files fails for a reason other than a whole-`request` comparison of a routed request.
- An API snapshot diff shows a name other than `route`, `rememberRoute` or `routeOf`.
- You have reason to think Elysia 2 names or fills the route differently (CI runs Elysia 2). Do not gate tests with `isElysia2` on a guess; report it, and the advisor checks the Elysia 2 CI job.

## Maintenance notes

- The route is recorded in the global `Logixlysia/log` derive and in `onError`. A request that ends before `derive` without an error (a `resolve` or `onRequest` that answers early) has no route, which is correct: no handler ran.
- `withRedaction` makes one more model call per record with a route. If its cost matters, a later change can let it skip `request.route`, which is a developer-written pattern.
- Plan 250 (OTLP semantic-convention attributes) leaves out `http.route` because "the record has no route template". Once this plan lands, `http.route` can be filled from `meta.request.route`; whichever of the two lands second should add that mapping, not re-derive the route. The ClickHouse plan (251) needs nothing: the key lands in the `attributes` map.
- `MemoryRecord` in `src/testing.ts` could expose `route` next to `method` and `path`; left out to keep this change to the record itself.
- A reviewer should check that `route` is read from the original request in `writeRecord` (not from `logRequest`), that text lines are unchanged, and that the key is absent, not `undefined`, when no route matched.
