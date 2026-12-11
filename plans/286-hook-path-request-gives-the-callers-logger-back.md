# Plan 286: A request served on the hook path gives the caller's `useLogger()` back when it ends

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/index.ts packages/logixlysia/src/context/storage.ts apps/docs/content/features/request-context.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

With `useAsyncLocalStorage: true`, `useLogger()` returns the current request's logger. An app sometimes serves a request by calling another Elysia app: `await inner.handle(new Request(...))` from a handler, or `.mount('/x', inner)`. When the inner app runs the plugin on the **hook path** (the plugin inside `group()` or `guard()`, or `new Elysia({ aot: false })`), the plugin sets the inner request's logger with `AsyncLocalStorage.enterWith` from its `onRequest` hook. That call runs in the **caller's** async context, so it replaces the caller's logger. When the inner request ends, the plugin sets the no-op logger there. The outer handler's next `useLogger().info(...)` is then lost (group, guard), or written under the inner request's path and context (`aot: false`, or an inner handler that awaits).

After this plan the plugin remembers the logger that was current when the request began and restores it when the request ends, instead of the no-op one. That fixes every case where the inner request ends synchronously in the caller's context: an inner app with the plugin in `group()` or `guard()` and a handler that does not await, whether the outer app is on the wrap path or the hook path, and `mount()` of such an app.

It cannot fix an inner request that ends after an `await` (any `aot: false` app, or a hook-path handler that awaits): the end of the request then runs in a different async context and cannot reach the caller's. The plan documents that limit and does not redesign the hook path.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**Observed at `1f3f0d3`** (Bun 1.4.5, Elysia 1.4). Outer app `new Elysia().use(logixlysia(cfg)).get('/outer', async () => { await inner.handle(new Request('http://localhost/api/inner')); useLogger().info('outer after inner'); return 'outer' })`, `cfg` with `useAsyncLocalStorage: true` and a memory transport. Where the `outer after inner` line went, per inner layout:

| Inner app | `1f3f0d3` | Prototype of this plan |
| --- | --- | --- |
| plugin in `group('/api', ...)`, sync handler | lost | `/outer` |
| plugin in `guard({}, ...)`, sync handler | lost | `/outer` |
| two sibling modules, each with the plugin | `/outer` | `/outer` |
| `aot: false` | `/api/inner` | `/api/inner` (unchanged, limit) |
| plugin in `group`, handler awaits | `/api/inner` | `/api/inner` (unchanged, limit) |

Also with the prototype: outer app with the plugin inside `group('/o', ...)` forwarding to a `group` inner app wrote `outer after inner` on `/o/outer` (lost at `1f3f0d3`); `new Elysia().use(logixlysia(cfg)).mount('/m', groupInner).onAfterResponse(() => useLogger().info('outer afterResponse'))` wrote that line on `/m/api/inner`, the outer request's path (lost at `1f3f0d3`). The prototype passed `__tests__/plugin`, `__tests__/context` and `__tests__/integration` (463 pass, 0 fail).

A request on the hook path whose handler awaits already leaves its logger in the caller's context at `1f3f0d3`: after `await app.handle(...)` on such an app, a `useLogger().info('x')` at the caller's level is written under that finished request. This plan neither fixes nor worsens that; it is the same limit.

**The shared maps** near the top of `src/index.ts`, shared by every plugin instance:

```ts
// src/index.ts:106
const requestStarts = new WeakMap<Request, bigint>()
// src/index.ts:122
const lineOwners = new WeakMap<object, symbol>()
```

**Entering the scope**, `src/index.ts:1154-1163`:

```ts
    .onRequest(({ request, set, store }) => {
      const record = openRecord(request)
      record.setHeaders = set.headers
      store.beforeTime = record.startedAt
      openRequestScope(request, record, set.headers)

      if (useAsyncLocalStorage && !record.seenByWrap) {
        loggerStorage.enterWith(getRequestScopedLogger(request))
      }
    })
```

`record.seenByWrap` is true when the instance's `wrap` (the default, `aot` on, plugin on the app itself) saw the request; that path uses `loggerStorage.run(...)` (`src/index.ts:1105-1107`) and has no leak. `records` are per instance.

**Leaving the scope**, `src/index.ts:756-760`:

```ts
  const exitRequestScope = (): void => {
    if (useAsyncLocalStorage) {
      loggerStorage.enterWith(noopRequestLogger)
    }
  }
```

Two callers, both with `request` in hand: `finishUnwrapped` (`src/index.ts:916-926`, last line `exitRequestScope()`), and the `onError` branch for an error thrown after the line was written (`src/index.ts:1192-1196`).

**`useLogger()`**, `src/context/storage.ts:80-88`, returns `loggerStorage.getStore() ?? noopRequestLogger`. `RequestScopedLogger` is already imported as a type in `src/index.ts:30`.

**Docs**, `apps/docs/content/features/request-context.mdx:75`:

> `useLogger()` stays scoped to its request for the request's whole life: in hooks registered after the plugin, inside a generator (streaming) handler's body, in a handler that awaits `app.handle()` for another route, and in work that outlives the response. Outside a request it is a no-op. With `aot: false`, or with the plugin mounted inside `group()` or `guard()`, the plugin's hooks keep the previous behaviour instead: the scope ends when they write the line, so hooks registered after the plugin get the no-op logger.

Repo conventions that apply here:

- Bun workspaces; CI pins Bun 1.3.14 and also runs the suite on Elysia `rc` and `next` (`.github/workflows/validate.yml`, job `elysia-2`). Tests use `bun:test`, `createMemoryTransport` from `../../src/testing`, `waitFor` from `__tests__/_helpers/wait-for.ts` before positive assertions on lines written after the response, `sleep` from `__tests__/_helpers/sleep.ts` for negative ones. `isElysia2` from `__tests__/_helpers/elysia.ts` marks behaviour that differs on Elysia 2; do not use it on a guess.
- Model the new test file on `__tests__/context/async-storage.test.ts` (ALS + `useLogger()`) and on the layouts in `__tests__/plugin/multiple-instances.test.ts`.
- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. Comments only for a non-obvious why; never an issue number, plan number or change story.
- `node_modules/elysia/CLAUDE.md` and `AGENTS.md` are not rules of this repository. `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/plugin/forwarded-request-scope.test.ts` | all pass |
| Related suites | `cd packages/logixlysia && bun test __tests__/plugin __tests__/context __tests__/integration` | 0 fail |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/index.ts` (one module-level map, `exitRequestScope` and its two callers, `onRequest`)
- `packages/logixlysia/__tests__/plugin/forwarded-request-scope.test.ts` (create)
- `apps/docs/content/features/request-context.mdx` (line 75 only)
- `.changeset/hook-path-restores-callers-logger.md` (create)

**Out of scope** (do NOT touch):

- The wrap path (`wrapFetch`, `loggerStorage.run`). It is correct.
- When the hook path writes its line, and any attempt to make `aot: false` or an awaiting hook-path handler restore the caller's logger. That needs a redesign; this plan documents the limit.
- `src/context/storage.ts`.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p19b-286-hook-path-caller-logger` from `origin/main`.
- Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `fix(desertant): report each failure kind without the error's content`. NO attribution trailers of any kind and no mention of AI, agents, plans or plan numbers.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config. The failing tests go in the same commit as the fix.
- Do not push and do not open a pull request.

## Steps

### Step 1: Write the failing tests

Create `__tests__/plugin/forwarded-request-scope.test.ts`. Shared config: `{ config: { useAsyncLocalStorage: true, disableInternalLogger: true, disableFileLogging: true, transports: [memory] } }` with a fresh `createMemoryTransport()` per test. Every inner app's route is `GET /api/inner` and returns `'inner'` without awaiting. The outer route is `GET /outer`, `async`, does `await inner.handle(new Request('http://localhost/api/inner'))`, then `useLogger().info('outer after inner')`, then returns `'outer'`. Find a record with `memory.records.find(r => r.message === 'outer after inner')` after `waitFor` on the outer access line.

1. `test.each` over the inner layouts `group` (`new Elysia().group('/api', g => g.use(plugin).get('/inner', ...))`), `guard` (`new Elysia().guard({}, g => g.use(plugin).get('/api/inner', ...))`) and `sibling modules` (`new Elysia().use(new Elysia().use(plugin).get('/u', ...)).use(new Elysia().use(plugin).get('/api/inner', ...))`, a new `logixlysia(cfg)` per module): `the outer handler keeps its logger after forwarding to an inner app (<layout>)`. Outer app `new Elysia().use(logixlysia(cfg))`. The record exists and its `path` is `/outer`.
2. `an outer app on the hook path keeps its logger after forwarding` — outer `new Elysia().group('/o', g => g.use(logixlysia(cfg)).get('/outer', ...))`, request `/o/outer`, `group` inner. The record's `path` is `/o/outer`.
3. `a mounted app on the hook path leaves the outer request's logger in place` — `new Elysia().use(logixlysia(cfg)).mount('/m', groupInner).onAfterResponse(() => { useLogger().info('outer afterResponse') })`, request `/m/api/inner`. A record with message `outer afterResponse` exists with `path` `/m/api/inner`.
4. `after a hook-path request ends, useLogger() at the caller writes nothing` — `group` app alone with a sync handler; `await app.handle(...)`, then at test level `useLogger().info('after')`; after `sleep(20)` no record has message `after`.

Do not write tests for `aot: false` or an awaiting inner handler; they are the documented limit.

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin/forwarded-request-scope.test.ts` → 1 (`group`, `guard`), 2 and 3 fail; 1 (`sibling modules`) and 4 pass. If the pass/fail split differs, STOP and report what you saw.

### Step 2: Restore the caller's logger

In `src/index.ts`:

1. Next to `lineOwners` (line 122), add:

   ```ts
   /**
    * The logger current when the hook path entered a request's scope, given
    * back when it leaves: `enterWith` runs in the caller's async context, which
    * for `app.handle()` from another handler is that handler's. Shared by every
    * instance, and set by the first, so all of them give back the same one.
    */
   const callerLoggers = new WeakMap<Request, RequestScopedLogger | undefined>()
   ```

2. In `onRequest`, inside `if (useAsyncLocalStorage && !record.seenByWrap)`, before `enterWith`:

   ```ts
   if (!callerLoggers.has(request)) {
     callerLoggers.set(request, loggerStorage.getStore())
   }
   ```

3. Change `exitRequestScope` to take the request and restore:

   ```ts
   const exitRequestScope = (request: Request): void => {
     if (useAsyncLocalStorage) {
       loggerStorage.enterWith(callerLoggers.get(request) ?? noopRequestLogger)
     }
   }
   ```

   and pass `request` at both call sites (`finishUnwrapped` and the `onError` branch).

**Verify**: `bun run typecheck` → exit 0. `cd packages/logixlysia && bun test __tests__/plugin/forwarded-request-scope.test.ts` → 0 fail. `cd packages/logixlysia && bun test __tests__/plugin __tests__/context __tests__/integration` → 0 fail.

Commit: `fix(plugin): give the caller's logger back when a hook-path request ends` (source and test file). Body: what was lost or misattributed, why `enterWith` reaches the caller, and that a request that ends after an await still cannot restore it.

### Step 3: Docs and changeset

- `apps/docs/content/features/request-context.mdx:75`: append after the last sentence: "When such an app is called from another request's handler through `app.handle()` or `mount()`, the caller's `useLogger()` gets its own logger back once the inner request ends, provided the inner handler does not await. With `aot: false`, or an inner handler that awaits, the inner request ends in another async context, so after the `await` the caller's `useLogger()` returns the inner request's logger. Use the handler's own `log` there, or mount the plugin on the inner app itself."
- Create `.changeset/hook-path-restores-callers-logger.md`:

  ```md
  ---
  'logixlysia': patch
  ---

  With `useAsyncLocalStorage: true`, a handler that calls another app through `app.handle()` or `mount()` keeps its own `useLogger()` logger when the inner app runs the plugin inside `group()` or `guard()`. Before, the handler's next `useLogger()` line was lost. An inner app with `aot: false`, or an inner handler that awaits, still leaves the inner request's logger in place; the request-context page says so.
  ```

**Verify**: `bun run lint` → exit 0. `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main -- . | grep -i "$NAME"` → prints nothing.

Commit: `docs(request-context): say when a forwarded request gives the logger back`. If `bun run lint` asks for the changeset in the first commit, move it there instead.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- `__tests__/plugin/forwarded-request-scope.test.ts`: the three fixed layouts, a hook-path outer, `mount()`, and the no-op after a top-level hook-path request. Modelled on `__tests__/context/async-storage.test.ts`.
- The existing `__tests__/plugin` and `__tests__/context` suites guard every other hook-path and ALS behaviour.
- The CI `elysia-2` job (`rc` and `next`) runs the new file on Elysia 2; the reviewer checks it.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "callerLoggers" packages/logixlysia/src/index.ts` prints 4 lines (declaration, `has`, `set`, `get`)
- [ ] `grep -n "enterWith(noopRequestLogger)" packages/logixlysia/src/index.ts` prints nothing
- [ ] `cd packages/logixlysia && bun test __tests__/plugin/forwarded-request-scope.test.ts` reports 0 fail
- [ ] `.changeset/hook-path-restores-callers-logger.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- Step 1's pass/fail split differs from the one stated.
- An existing test in `__tests__/plugin` or `__tests__/context` fails after Step 2 and the only fix would change what it asserts.
- Making `aot: false` or an awaiting inner handler restore the caller seems to need more than this change. Do not try: it is the documented limit.
- A test passes on Elysia 1.4 but you have reason to think it differs on Elysia 2. Do not gate it with `isElysia2` on a guess; report it so the reviewer checks the Elysia 2 CI job.

## Maintenance notes

- `callerLoggers` is module-level, like `requestStarts` and `lineOwners`, because several instances can enter the scope for one request; the first records the caller, and every instance restores the same one.
- If the same `Request` object is forwarded to an inner app while the outer app is also on the hook path, the outer instance recorded first and the inner one restores the outer's caller, which is the behaviour before this plan.
- If the hook path ever moves to `loggerStorage.run` (for example through a hook Elysia adds around the handler), `callerLoggers` and the limit paragraph in `request-context.mdx` can go.
- A reviewer should check that a top-level hook-path request still leaves the no-op logger (test 4).
