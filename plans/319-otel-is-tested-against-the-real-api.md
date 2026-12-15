# Plan 319: The OpenTelemetry integration is tested against the real `@opentelemetry/api`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- packages/logixlysia/package.json packages/logixlysia/src/otel.ts packages/logixlysia/src/helpers/otel-api.ts packages/logixlysia/__tests__/otel apps/docs/content/integrations/otel.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW (tests, devDependencies and one docs sentence; no shipped code changes)
- **Depends on**: none
- **Category**: tests
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

`logixlysia/otel` reads the active span through `@opentelemetry/api` (`otelEnricher`, `injectTraceContext`), and the only tests of that path replace the API with a hand-written mock whose `getSpan` returns a span whatever context it is given. The real question, whether the span a tracing plugin starts is still the active one in the hook where the enricher runs, is never asked. A change in the API, in how a tracing plugin enters its context, or a refactor that moves the enricher outside the span would all pass CI while trace correlation went silent for users. No workspace installs the API today, so nothing in the suite can see it.

After this plan the suite runs a real `@opentelemetry/api` with a real context manager and tracer provider, starts a server span per request the way `@elysiajs/opentelemetry` does, registers the tracing plugin both before and after logixlysia, and checks that every line of the request carries that span's trace id. The mock tests stay.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**The code under test** (not to be changed):

```ts
// src/helpers/otel-api.ts:20-33
export const getOtelApi = (): OtelApi | null => {
  if (otelApi !== undefined) {
    return otelApi
  }
  try {
    // A CommonJS bundle leaves import.meta.url undefined and createRequire
    // throws, which reads the same as OpenTelemetry not being installed.
    const requireOtel = createRequire(import.meta.url)
    otelApi = requireOtel('@opentelemetry/api') as OtelApi
  } catch {
    otelApi = null
  }
  return otelApi
}

// src/otel.ts:33-50
const activeSpanFields = () => {
  const api = getOtelApi()
  if (!api) {
    return
  }

  const span = api.trace.getSpan(api.context.active())
  if (!span) {
    return
  }

  const { traceId, spanId, traceFlags } = span.spanContext()
  return {
    span_id: spanId,
    trace_id: traceId,
    ...flagFields(traceFlags)
  } satisfies TraceContextFields
}
```

**The mock tests**, `__tests__/otel/otel-mock.test.ts` (173 lines). The mock, `:22-29`:

```ts
const getSpanMock = mock((): FakeSpan | undefined => ({
  spanContext: () => fakeSpanContext
}))

mock.module('@opentelemetry/api', () => ({
  context: { active: () => ({}) },
  trace: { getSpan: getSpanMock }
}))
```

**The "not installed" test**, `__tests__/otel/otel.test.ts` (43 lines). It runs a script with `bun -e` from the package root (`spawnSync({ cmd: ['bun', '-e', script], cwd: \`${import.meta.dir}/../..\` })`), because the mock above is process-wide. The script (`:9-24`) imports `./src/logger`and`./src/otel`and throws unless`injectTraceContext`returns`undefined` and the request context stays empty.

**The package**, `packages/logixlysia/package.json:133-153`: `@opentelemetry/api` is an optional peer (`^1.9.0`); `devDependencies` are `@elysiajs/node`, `@repo/typescript-config`, `@types/bun`, `ai`, `bunup`, `elysia`. `bun.lock` has no OpenTelemetry package.

**What was found while prototyping this plan at `612274d5`** (all checked on Bun 1.3.14 and 1.4.4):

1. Once `@opentelemetry/api` is installed, `mock.module('@opentelemetry/api', ...)` no longer replaces what `getOtelApi` loads: `createRequire(import.meta.url)('@opentelemetry/api')` resolves the package's CommonJS entry (`node_modules/@opentelemetry/api/dist/index.cjs`), which the specifier mock does not cover. Six of the seven mock tests then fail. Mocking the resolved path, `mock.module(createRequire(import.meta.url).resolve('@opentelemetry/api'), ...)`, fixes it: 7 pass on both Bun versions.
2. Once it is installed, the "not installed" test still passes, but vacuously: the API loads, no span is active, and `injectTraceContext` returns `undefined` anyway. The script must hide the package itself. Overriding `Module._resolveFilename` from `node:module` for that one specifier before importing `src` makes `getOtelApi()` return `null` on both Bun versions (a Bun runtime plugin with `onResolve` does not affect `createRequire`, checked).
3. `@elysiajs/opentelemetry` 1.4.11 depends on `@opentelemetry/sdk-node` `^0.200.0`, which `bun audit` reports with high advisories (`@opentelemetry/exporter-prometheus` GHSA-q7rr-3cgh-j5r3, `@opentelemetry/propagator-jaeger` GHSA-45rx-2jwx-cxfr) and a moderate one (`@opentelemetry/core` 2.0.0, GHSA-8988-4f7v-96qf). The repository's Dependency Review workflow runs on every pull request, so this plan does not add it. The fixture below starts the server span the way that plugin does (`new Elysia({ name }).wrap((fn, request) => tracer.startActiveSpan('…', { kind: SpanKind.SERVER }, ctx, span => (...args) => context.with(trace.setSpan(ctx, span), () => fn(...args))))`, read in its `dist/index.mjs`). The real plugin was also run once by hand with logixlysia in both orders: the lines carried its server span's trace id.
4. With `@opentelemetry/api` 1.10.0, `@opentelemetry/sdk-trace` 3.1.2 and `@opentelemetry/context-async-hooks` 3.1.2 (all peer ranges satisfied: `sdk-trace` 3.1.2 wants api `>=1.10.0 <1.11.0`), the fixture below wrote both lines with the exported server span's trace id, in both orders. Making `activeSpanFields` read the API's `ROOT_CONTEXT` instead of `api.context.active()` made both new tests fail, so they catch the break they exist for. The whole suite passed on Bun 1.3.14 (2478 pass, 1 skip, 0 fail), `tsc` exited 0, and `ultracite check` passed on the four test files. Note the 3.x API: the provider class is `TracerProvider` (2.x called it `BasicTracerProvider`) and `SimpleSpanProcessor` takes `{ exporter }`.

**Test helpers**: `__tests__/_helpers/child-process.ts` exports `CHILD_PROCESS_TIMEOUT_MS` (30 s); `__tests__/_helpers/wait-for.ts` exports `waitFor(predicate)` (polls every 10 ms, up to 1 s).

**The docs page**, `apps/docs/content/integrations/otel.mdx` (43 lines). `:41` describes what lands on the lines; `:43` says "Logixlysia does not start an OpenTelemetry SDK—you bring your own tracer provider and instrumentation."

Repo conventions that apply here:

- CI pins Bun 1.3.14 and runs the suite again on Elysia `rc` with Bun 1.4.5. Lint is Ultracite (oxlint + oxfmt); never disable a rule or edit lint config. `no-await-in-loop` and `prefer-destructuring` are on, which is why the fixture uses `waitFor` and `process.argv.at(2)`.
- `scripts/check-changeset.ts` asks for a changeset only when a file under `packages/logixlysia/src/` changes. This plan changes none, so it adds no changeset.
- Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`. Do not name it anywhere else: code, comments, tests, commits, docs, PR text.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Add devDependencies | `cd packages/logixlysia && bun add --dev @opentelemetry/api@^1.10.0 @opentelemetry/sdk-trace@^3.1.2 @opentelemetry/context-async-hooks@^3.1.2` | exit 0 |
| OTel tests | `cd packages/logixlysia && bun test __tests__/otel` | 10 pass, 0 fail |
| Audit the new packages | `bun audit 2>&1 \| grep -i -A2 "opentelemetry"` | prints nothing |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` (repo root) | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/package.json` (`devDependencies` only)
- `bun.lock` (written by `bun add`; never edit by hand)
- `packages/logixlysia/__tests__/otel/otel-mock.test.ts` (the `mock.module` target and one import)
- `packages/logixlysia/__tests__/otel/otel.test.ts` (the script and its comment)
- `packages/logixlysia/__tests__/otel/otel-real.test.ts` (create)
- `packages/logixlysia/__tests__/otel/real-otel-app.ts` (create)
- `apps/docs/content/integrations/otel.mdx` (one sentence)

**Out of scope** (do NOT touch):

- `packages/logixlysia/src/**`. If a real-API test fails because of the source, STOP (see below).
- `peerDependencies` of `@opentelemetry/api` (stays `^1.9.0`).
- `@elysiajs/opentelemetry` and `@opentelemetry/sdk-node` as dependencies (advisories, see finding 3).
- `bunfig.toml` coverage thresholds.
- `plans/**`, `CHANGELOG.md` files, `.changeset/**`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p20b-319-otel-real-api` from `origin/main`.
- Atomic Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `fix(output): replace only the value that cannot be serialized`.
- NO attribution of any kind: no `Co-Authored-By`, no "Generated with", no mention of AI, agents, plans or plan numbers, in commits or PR text.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do not push and do not open a pull request unless your dispatcher tells you to. If you open one, open it ready for review with a `type(scope): subject` title.

## Steps

### Step 1: Install the real API and see the mock tests break

Run the "Add devDependencies" command. Then `cd packages/logixlysia && bun test __tests__/otel`.

**Verify**: `git diff --stat` shows only `packages/logixlysia/package.json` and `bun.lock`; `package.json` has the three packages under `devDependencies`, not `dependencies`. The test run shows 6 failures in `otel-mock.test.ts` (finding 1) and the `otel.test.ts` test passing. If the mock tests do not fail, note it and go on; if anything else fails, STOP. `bun audit 2>&1 | grep -i -A2 "opentelemetry"` prints nothing (if it prints an advisory for one of the three packages, STOP and report it).

### Step 2: Point the mock at what `getOtelApi` loads

In `__tests__/otel/otel-mock.test.ts`, add `import { createRequire } from 'node:module'` and change the mock target:

```ts
// getOtelApi loads the package through createRequire, which resolves its
// CommonJS entry; a mock of the bare specifier would not replace that file.
mock.module(
  createRequire(import.meta.url).resolve('@opentelemetry/api'),
  () => ({
    context: { active: () => ({}) },
    trace: { getSpan: getSpanMock }
  })
)
```

**Verify**: `cd packages/logixlysia && bun test __tests__/otel/otel-mock.test.ts` → 7 pass, 0 fail.

### Step 3: Make the "not installed" test hide the package

In `__tests__/otel/otel.test.ts`, replace the first three lines of `script` (the two static imports) with the block below, keep the rest of the script, and extend the comment above `script` with one sentence: "The package is a devDependency, so the script hides it from `require` before it loads `src`."

```ts
import Module from 'node:module'

const resolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === '@opentelemetry/api') {
    throw Object.assign(new Error('Cannot find module ' + request), {
      code: 'MODULE_NOT_FOUND'
    })
  }
  return resolve.call(this, request, ...rest)
}

const { getOtelApi } = await import('./src/helpers/otel-api')
const { createLogger } = await import('./src/logger')
const { injectTraceContext } = await import('./src/otel')

if (getOtelApi() !== null) {
  throw new Error('expected @opentelemetry/api to be unresolvable')
}
```

The imports must be dynamic and come after the override, so `src` is loaded with the package hidden.

**Verify**: `cd packages/logixlysia && bun test __tests__/otel/otel.test.ts` → 1 pass. Then prove the guard bites: temporarily delete the `Module._resolveFilename = ...` assignment, rerun → 1 fail with `expected @opentelemetry/api to be unresolvable`; restore it → 1 pass.

### Step 4: Add the real-API tests

Create `__tests__/otel/real-otel-app.ts` (a script, not a test file; `bun test` only picks up `*.test.ts`):

```ts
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
// Elysia handles it.
const tracing = new Elysia({ name: 'tracing' }).wrap((fn, request) => {
  const parent = propagation.extract(
    context.active(),
    Object.fromEntries(request.headers)
  )
  return tracer.startActiveSpan(
    'request',
    { kind: SpanKind.SERVER },
    parent,
    span =>
      (...args: unknown[]) =>
        context.with(trace.setSpan(parent, span), async () => {
          try {
            return await (fn as (...input: unknown[]) => unknown)(...args)
          } finally {
            span.end()
          }
        })
  )
})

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
```

Create `__tests__/otel/otel-real.test.ts`:

```ts
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'bun'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'

interface Line {
  context?: Record<string, unknown>
  message: string
}
interface ExportedSpan {
  kind: number
  spanId: string
  traceId: string
}

const run = (order: string): { lines: Line[]; spans: ExportedSpan[] } => {
  const result = spawnSync({
    cmd: ['bun', `${import.meta.dir}/real-otel-app.ts`, order],
    cwd: `${import.meta.dir}/../..`,
    stderr: 'pipe'
  })
  if (result.exitCode !== 0) {
    throw new Error(`Subprocess failed:\n${result.stderr.toString()}`)
  }
  return JSON.parse(result.stdout.toString())
}

describe('logixlysia/otel with the real OpenTelemetry API', () => {
  for (const order of ['tracing-first', 'logging-first']) {
    test(
      `${order}: every line carries the request's trace`,
      () => {
        const { lines, spans } = run(order)
        const server = spans.find(span => span.kind === 1)
        expect(server).toBeDefined()
        expect(lines.map(line => line.message)).toEqual(['in handler', ''])
        for (const line of lines) {
          expect(line.context?.trace_id).toBe(server?.traceId)
          expect(spans.map(span => span.spanId)).toContain(
            line.context?.span_id as string
          )
          expect(line.context?.trace_sampled).toBe(true)
        }
      },
      CHILD_PROCESS_TIMEOUT_MS
    )
  }
})
```

(`SpanKind.SERVER` is `1`.) Run `bun run format` afterwards; the formatter may rewrap lines.

**Verify**: `cd packages/logixlysia && bun test __tests__/otel` → 10 pass, 0 fail. Then prove the new tests catch a broken enricher: in `src/otel.ts:39` temporarily change `api.context.active()` to `(api as unknown as { ROOT_CONTEXT: unknown }).ROOT_CONTEXT` (the real API exports the empty root context under that name), rerun `bun test __tests__/otel/otel-real.test.ts` → 2 fail; restore the line with `git checkout -- packages/logixlysia/src/otel.ts` → 2 pass. `git status --short packages/logixlysia/src` prints nothing.

Commit: `test(otel): check trace correlation against the real OpenTelemetry API`. Body: the suite only ran a hand mock whose `getSpan` ignores the context; the real API, context manager and tracer provider now run in a child process, with the tracing plugin before and after logixlysia; the mock now targets the CommonJS entry `getOtelApi` loads, and the "not installed" test hides the package, since both stopped testing anything once the API was installed. Name the three devDependencies and why `@elysiajs/opentelemetry` was not added (its `sdk-node` 0.200 has open advisories).

### Step 5: One docs sentence

In `apps/docs/content/integrations/otel.mdx`, after the paragraph at `:41`, add: "The enricher reads the span that is active while Elysia handles the request, so a tracing plugin such as `@elysiajs/opentelemetry` can be registered before or after logixlysia."

**Verify**: `bun run lint` → exit 0. `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main -- . ':!apps/docs/content/comparison.mdx' ':!apps/docs/content/migration-from-*.mdx' | grep -i "$NAME"` → prints nothing.

Commit: `docs(otel): say the tracing plugin can come before or after`.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Two new tests in `__tests__/otel/otel-real.test.ts`, one per plugin order, through `real-otel-app.ts` in a child process. There is no feature to fail on `main`'s source; Step 4 proves they fail on a broken enricher by a temporary mutation that is reverted.
- The seven mock tests keep their assertions; only their mock target changes (Step 2).
- The "not installed" test gains a guard that it really ran without the package; Step 3 proves the guard by removing the override once.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n '"@opentelemetry/api": "^1.10.0"' packages/logixlysia/package.json` prints one line, inside `devDependencies`
- [ ] `grep -n "opentelemetry" packages/logixlysia/package.json | grep -c "sdk-node\|@elysiajs/opentelemetry"` prints `0`
- [ ] `cd packages/logixlysia && bun test __tests__/otel` reports 10 pass, 0 fail
- [ ] `git diff --name-only origin/main...HEAD -- packages/logixlysia/src .changeset` prints nothing
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A real-API test fails with the source unchanged: the lines carry no `trace_id`, a different one, or only in one order. That is a bug in `src/`, which this plan must not fix; report the order, the printed `lines` and `spans`, and the Bun version.
- `bun add` resolves `@opentelemetry/sdk-trace` to something other than 3.x, or the 3.x API differs from the fixture (no `TracerProvider`, or `SimpleSpanProcessor` does not take `{ exporter }`).
- `bun audit` reports an advisory for one of the added packages.
- A test outside `__tests__/otel` changes result after the install (another test may have relied on the API being absent).
- `bun run check` asks for a changeset.

## Maintenance notes

- `real-otel-app.ts` stands in for a tracing plugin with the same `wrap` shape `@elysiajs/opentelemetry` 1.4.11 uses. If that plugin changes how it enters its context (for example, moves to hooks), add it as a devDependency once its `@opentelemetry/sdk-node` has no open advisory, and run the fixture with it instead.
- The mock tests now depend on the package being installed (`createRequire(...).resolve` throws otherwise). That is true for as long as it is a devDependency.
- `Module._resolveFilename` is an internal hook of Node's module system that Bun implements. If a Bun upgrade drops it, the "not installed" test fails loudly on its new guard rather than passing vacuously; the fallback is to run that script from a temporary copy of `src` with no `node_modules` above it.
- Deferred: a test for a `traceparent` header continuing an upstream trace through the real propagator (the fixture already extracts it, but no test sends one).
