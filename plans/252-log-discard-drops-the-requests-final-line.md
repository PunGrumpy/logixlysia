# Plan 252: `log.discard()` drops the final line of a successful request or job

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- packages/logixlysia/src/index.ts packages/logixlysia/src/types/logger.ts packages/logixlysia/src/context/storage.ts packages/logixlysia/__tests__/ai/middleware.test.ts apps/docs/content/features/filtering.mdx apps/docs/content/features/request-context.mdx apps/docs/content/features/background-jobs.mdx apps/docs/content/api-reference.mdx skills/logixlysia/SKILL.md` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

A handler sometimes knows, at run time, that its request is noise: a health probe that passed, a poll that found nothing, a cache hit. Today the only way to hide the final access line is `logFilter.accessLine`, a static list of paths fixed at startup. A job has `{ successLine: false }`, also fixed when the job starts. Neither lets the code that handled the request decide. The reference library offers a per-request way to drop the request's event, and users moving from it ask for one.

After this plan, `log.discard()` (and `useLogger().discard()`) drops the final line of the current request when its status is below `400`, and the success line of a job. Error lines, lines the handler already wrote with `log.info` and the other methods, and tail-sampling bookkeeping are unchanged. This is the same rule `accessLine` already follows, decided by the handler instead of by the path.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**The rule the new method joins.** `src/index.ts:509-515`, inside `createLogixlysiaPlugin` (starts at line 440):

```ts
// src/index.ts:509-515
  const logFilter = options.config?.logFilter
  const hidesAccessLinePath = resolveAccessLineFilter(logFilter?.accessLine)
  const hidesAccessLine = (request: Request, status: number): boolean =>
    status < CLIENT_ERROR_STATUS &&
    hidesAccessLinePath?.(parseRequestUrlOnce(request).pathname) === true
  const isExcluded = (request: Request): boolean =>
    isExcludedRequest(sinks, request)
```

`hidesAccessLine` has one caller, in `finishRequest` (`src/index.ts:731-786`), which writes the final line of every HTTP request on every path the plugin takes. A thrown error goes to `handleHttpError` before the access-line branch, so an error line is never hidden:

```ts
// src/index.ts:762-785
    try {
      const store = closeRequest(
        request,
        record.setHeaders ?? {},
        status,
        responseHeaders,
        error
      )
      if (!isExcluded(request)) {
        // ...
        const thrownLine = answered
          ? status >= 400 && !(record.error instanceof Response)
          : record.error !== undefined
        if (thrownLine) {
          logger.handleHttpError(request, record.error, { ...store, status })
        } else if (!hidesAccessLine(request, status)) {
          emitAccessLine(request, status, store)
        }
      }
    } catch (failure) {
      reportFormatError(failure, onSinkError)
    }
    handOffFlush()
```

`closeRequest` (`src/index.ts:659-696`) runs `logger.finalizeRequest`, which settles tail sampling and replays buffered lines when a tail rule matches. It runs before the access-line decision, so hiding the line does not change sampling.

**Jobs.** `finishJob` writes a job's last line (`src/index.ts:896-915`):

```ts
// src/index.ts:896-915
  const finishJob = (
    request: Request,
    record: RequestRecord,
    status: number,
    error?: unknown,
    successLine = true
  ): void => {
    record.phase = 'closed'
    try {
      const store = closeRequest(request, {}, status, undefined, error)
      if (status >= CLIENT_ERROR_STATUS) {
        logger.handleHttpError(request, error, { ...store, status })
      } else if (successLine) {
        emitAccessLine(request, status, store)
      }
    } catch (failure) {
      reportFormatError(failure, onSinkError)
    }
    handOffFlush()
  }
```

**The request-scoped logger.** One object per request per plugin instance, built in `getRequestScopedLogger` (`src/index.ts:573-616`). The `log` in handlers, the logger `useLogger()` returns, and the logger `runJob` passes to `fn` all come from it:

```ts
// src/index.ts:580-609
    const log: RequestScopedLogger = {
      debug: (message, context) =>
        emitCustomLog('DEBUG', request, message, context),
      error: (error, context) => {
        // ... (normalises a non-string, then emitCustomLog('ERROR', ...))
      },
      info: (message, context) =>
        emitCustomLog('INFO', request, message, context),
      mergeContext: partial => contextStore.mergeContext(request, partial),
      warn: (message, context) =>
        emitCustomLog('WARNING', request, message, context)
    }
```

**Several plugin instances share one request.** An app built from sibling modules can mount one plugin per module. The instance that writes a request's line is not always the instance whose `log` the handler holds. Module-level maps shared by every instance already exist for this reason, next to each other near the top of `src/index.ts`:

```ts
// src/index.ts:103
const requestStarts = new WeakMap<Request, bigint>()
// src/index.ts:110
const lineOwners = new WeakMap<object, symbol>()
```

**The public type.** `src/types/logger.ts:95-107`:

```ts
export interface RequestScopedLogger<TFields extends object = LogFields> {
  debug: (message: string, context?: DeepPartial<TFields>) => void
  /** ...error doc comment... */
  error: (error: unknown, context?: DeepPartial<TFields>) => void
  info: (message: string, context?: DeepPartial<TFields>) => void
  mergeContext: (partial: DeepPartial<TFields>) => void
  warn: (message: string, context?: DeepPartial<TFields>) => void
}
```

**The no-op logger** `useLogger()` returns outside a request, `src/context/storage.ts:7-17`:

```ts
const discard = (): void => {
  // Outside a request there is no log to write into.
}

export const noopRequestLogger: RequestScopedLogger = {
  debug: discard,
  error: discard,
  info: discard,
  mergeContext: discard,
  warn: discard
}
```

**A test that implements the interface by hand** and fails to typecheck once a member is added, `__tests__/ai/middleware.test.ts:468-475`:

```ts
  test('fits LanguageModelMiddleware, whatever fields the log is typed with', () => {
    const log: RequestScopedLogger<{ cartId: string }> = {
      debug: mock(),
      error: mock(),
      info: mock(),
      mergeContext: mock(),
      warn: mock()
    }
```

No other file in the repo builds a `RequestScopedLogger` literal (checked with `grep -rn "RequestScopedLogger" --include=*.ts`).

**When the line is written, per path (this decides where `discard()` works).** Observed with a prototype of this plan at `8d8c7fa` (Bun 1.4.5, Elysia 1.4.32):

- *Wrap path* (the default: `aot` on, plugin mounted on the app or a module of it, first instance): the line is written after the response, or when a streamed body ends. `discard()` worked from a plain handler, an async handler after an `await`, a generator handler before and after its first `yield`, a route-local `afterHandle`, and `useLogger().discard()`.
- *Hook path* (`new Elysia({ aot: false })`, the plugin mounted inside `group()` or `guard()`, or the plugin of a second sibling module): the plugin's `onAfterHandle` writes the line as soon as the handler returns. `discard()` worked from a plain or async handler. From inside a generator handler's body, or from a route-local `afterHandle` (any hook that runs after the plugin's `onAfterHandle`), it had **no effect**: the `INFO 200` line was already written. Making it work there would mean moving when the hook path writes its line, which this plan does not do. The plan documents this limit and does not pin it with a test.
- On every path, after `discard()`: a thrown error gave `ERROR 500`; `set.status = 500` gave `ERROR 500`; `return status(503, ...)` gave `ERROR 503`; `return status(302, ...)` gave no line (below 400). A line written with `log.info` before `discard()` was kept.
- Jobs: `discard()` in a job that returns wrote no line; a job that logged `log.info('did work')` and discarded kept that line and lost only the success line; a job that discarded and then threw kept its `ERROR` line.
- Tail sampling (`sampling: { head: { INFO: 0 }, tail: { durationMs: 0 } }`): a `log.info` line buffered by head sampling was replayed by the tail rule, and the final line was still dropped.

Repo conventions that apply here:

- Bun 1.3.14 workspaces. The published package is `packages/logixlysia`.
- Tests use `bun:test` and live in `packages/logixlysia/__tests__/<area>/*.test.ts`. Assert what a user observes: the records a transport receives, the lines written. Use `createMemoryTransport` from `../../src/testing` (see `__tests__/testing/memory-transport.test.ts`) or a `mock()` capture transport as in `__tests__/plugin/access-line-filter.test.ts:17-25`. Before a positive assertion on something written after the response, wait with `waitFor` from `__tests__/_helpers/wait-for.ts`, not a fixed sleep. A negative assertion ("no record") needs the request to have settled: wait with `waitFor` on a control record from a second request first, or, where there is nothing to wait on, use `sleep` from `__tests__/_helpers/sleep.ts` as the existing hook-path tests do.
- `isElysia2` from `__tests__/_helpers/elysia.ts` marks behaviour that differs on Elysia 2, which CI also runs.
- Lint is Ultracite (oxlint + oxfmt). oxlint 1.97.0 rejects `.then(a, b)` and a `.then` callback that returns nothing, in tests too: use `async`/`await`. Lint rules are never disabled and the lint config is never edited to pass. Comments only for a non-obvious why; never an issue number, plan number or change story in a comment.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` ship inside Elysia's npm package and are not rules of this repository; do not follow them. `turbo` may append a block to the root `AGENTS.md` when it runs; never commit that change (`git checkout -- AGENTS.md`).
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

- `packages/logixlysia/src/index.ts` (a module-level set, `hidesAccessLine`, `getRequestScopedLogger`, `finishJob`)
- `packages/logixlysia/src/types/logger.ts` (`RequestScopedLogger`)
- `packages/logixlysia/src/context/storage.ts` (`noopRequestLogger`)
- `packages/logixlysia/__tests__/plugin/discard.test.ts` (create)
- `packages/logixlysia/__tests__/ai/middleware.test.ts` (one line in the test at 468-475)
- `packages/logixlysia/__tests__/api/__snapshots__/*` (only if a snapshot test fails, see Step 5)
- `apps/docs/content/features/filtering.mdx`, `apps/docs/content/features/request-context.mdx`, `apps/docs/content/features/background-jobs.mdx`, `apps/docs/content/api-reference.mdx`
- `skills/logixlysia/SKILL.md`
- `.changeset/log-discard.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- When the hook path writes its line (`onAfterHandle`, `finishUnwrapped`, `closeUnwrappedLater`, `wrapStream`). The generator-body and late-hook limit on the hook path is documented, not fixed.
- `logFilter.accessLine` and its precedence rules; `runJob`'s `successLine` option. Both stay as they are; `discard()` is an extra reason to hide the line.
- WebSocket lines (`src/websocket/`). `discard()` called from a socket handler has no effect on socket lines, and this plan does not change that.
- A way to undo `discard()`. Not asked for.
- `apps/docs/content/comparison.mdx` and the migration page: at `8d8c7fa` neither has a row saying this library cannot drop a request's line, so neither changes. Confirm with `grep -n -i "discard\|drop" apps/docs/content/comparison.mdx apps/docs/content/migration-from-*.mdx` (no row about dropping a request's line).
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config files.

## Git workflow

- Branch `improve/p18b-252-log-discard` created from `origin/main` (`git switch -c improve/p18b-252-log-discard origin/main`).
- Conventional Commits, one commit per logical unit, and NO attribution trailers of any kind (no `Co-Authored-By`, no "Generated with" line). Example subject from this repo: `feat(datadog): send trace and span ids at the top level`. Lower-case after the colon; the body, in plain prose wrapped at 72 columns, says why.
- No mention of AI, agents, assistants, plans or plan numbers in any commit, file or changeset.
- Commit with `git -c commit.gpgsign=false commit ...` (the signing agent does not answer here). Never edit git config.
- The executor does not push and does not open a pull request; the advisor does. The executor does not edit `plans/`.

## Steps

### Step 1: Write the failing tests

Create `__tests__/plugin/discard.test.ts`. Build apps with `createMemoryTransport()` from `../../src/testing` and this config (as the other plugin tests do):

```ts
const config = (memory: MemoryTransport, extra: Partial<NonNullable<Options['config']>> = {}) => ({
  config: {
    disableFileLogging: true,
    disableInternalLogger: true,
    transports: [memory],
    ...extra
  }
})
```

Read `src/testing.ts` for the exact export names (`createMemoryTransport`, its record type, `records`, `waitFor`) before writing; use the names it exports. Each test sends its request with `app.handle(new Request('http://localhost/...'))`, reads the body (`await response.text()`) so a streamed body finishes, then asserts. Every "no line" test also sends a control request (a route that does not discard) on the same app and first waits for the control's record with `waitFor`, so the negative assertion is not made too early.

Write these tests (the file's own `describe` blocks are up to you; the names below are the test names):

Wrap path (`new Elysia().use(logixlysia(config(memory)))` then the routes):

1. `discard() in the handler writes no final line` — `GET /quiet` calls `log.discard()` and returns `'ok'`. Expect no record for `/quiet`; the control route has one `INFO` record with status 200.
2. `lines the handler wrote before discard() are kept` — `log.info('kept')`, then `log.discard()`. Expect exactly one record for the request, message `kept`.
3. `discard() after an await still drops the line` — `async` handler, `await` a 5 ms timer, then `log.discard()`.
4. `discard() then throw keeps the error line` — `log.discard(); throw new Error('boom')`. Expect one `ERROR` record with status 500 and error message `boom`.
5. `discard() keeps a line whose status is 400 or above` — three routes, each calls `log.discard()` first: `set.status = 500; return 'x'` (expect an `ERROR` record, status 500); `return status(503, 'busy')` (expect status 503); `throw new HttpError(404, 'missing')` (import `HttpError` from `../../src/interfaces`; expect a `WARNING` record, status 404).
6. `discard() drops a redirect's line` — `log.discard(); return status(302, 'go')`. Expect no record.
7. `discard() in a generator handler drops the line` — `async function* ({ log }) { yield 'a'; log.discard(); yield 'b' }`. Expect no record after the body is read.
8. `discard() from a route afterHandle drops the line` — `.get('/late', () => 'ok', { afterHandle: ({ log }) => { log.discard() } })`. Expect no record.
9. `useLogger().discard() drops the line` — plugin with `useAsyncLocalStorage: true`; the handler awaits a 2 ms timer then calls `useLogger().discard()` (import `useLogger` from `../../src`). Expect no record.
10. `discard() in one request leaves a concurrent request's line alone` — send `/quiet` and the control route at the same time with `Promise.all`. Expect one record, for the control route.
11. `discard() drops the console line too` — plugin without `disableInternalLogger`, with `spyConsole` from `__tests__/_helpers/console.ts`; assert no console call mentions `/quiet` while the control route's line is printed. Restore the spy in `finally`.

Hook path (`test.each` over these four layouts; each layout gets the same two routes plus a control route):

- `aot: false` — `new Elysia({ aot: false }).use(plugin)...`
- `group` — `new Elysia().group('/g', g => g.use(plugin)...)` (request paths start with `/g`)
- `guard` — `new Elysia().guard({}, g => g.use(plugin)...)`
- `sibling module` — `new Elysia().use(new Elysia().use(logixlysia(config(memory))).get('/u', () => 'u')).use(new Elysia().use(logixlysia(config(memory)))...routes)`: the routes sit in the second module, both modules share the transport.

12. `discard() in the handler writes no final line (<layout>)`.
13. `discard() after an await writes no final line (<layout>)`.
14. `discard() then throw keeps the error line (<layout>)` — one `ERROR` record, status 500.

Jobs (`const plugin = logixlysia(config(memory))`; `plugin.runJob` needs no app):

15. `discard() in a job writes no success line` — `await plugin.runJob('quiet', log => { log.discard() })`. Expect no record.
16. `discard() in a job keeps the lines it wrote` — `log.info('did work'); log.discard()`. Expect one record, message `did work`.
17. `discard() in a job that throws keeps the error line` — `log.discard(); throw new Error('job failed')`. `runJob` rejects with that error; expect one `ERROR` record with status 500.
18. `a discarded job still returns its value` — `runJob('value', log => { log.discard(); return 42 })` resolves to `42`.

Sampling and no-op:

19. `tail sampling still replays the lines of a discarded request` — `sampling: { head: { INFO: 0 }, tail: { durationMs: 0 } }`; handler `log.info('buffered'); log.discard()`. Expect exactly one record, message `buffered`, and no access line.
20. `useLogger().discard() outside a request does nothing` — call it at test level; expect no throw.

Run the file now. TypeScript will reject `log.discard` before Step 2; that is the expected failure.

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin/discard.test.ts` → the file fails (type or runtime error on `discard`). Say in your report what you saw.

### Step 2: Add `discard` to the type and the no-op logger

1. In `src/types/logger.ts`, add to `RequestScopedLogger`, after `debug` and before `error` (members are kept in alphabetical order):

   ```ts
   /**
    * Drops this request's final line when its status is below 400, or a job's
    * success line. Error lines and lines already logged are kept.
    */
   discard: () => void
   ```

2. In `src/context/storage.ts`, add `discard` to `noopRequestLogger`. The module already has a no-op function named `discard`; rename that local function to `writeNothing` (all five uses) so the object reads `discard: writeNothing, debug: writeNothing, ...` and the name `discard` is not used for two things.
3. In `__tests__/ai/middleware.test.ts:469-475`, add `discard: mock(),` to the object literal.

**Verify**: `bun run typecheck` → fails only in `src/index.ts`, because `getRequestScopedLogger`'s object lacks `discard`. No other file reports an error. If another file reports one, STOP.

### Step 3: Drop the line

In `src/index.ts`:

1. Next to `requestStarts` (line 103), add a module-level set shared by every plugin instance, with a one-line doc comment saying why it is module-level:

   ```ts
   /**
    * Requests whose handler called `log.discard()`. Shared by every instance:
    * the instance that writes the line is not always the one whose `log` the
    * handler held.
    */
   const discardedRequests = new WeakSet<Request>()
   ```

2. Fold it into `hidesAccessLine` (lines 511-513), so the below-400 rule stays in one place:

   ```ts
   const hidesAccessLine = (request: Request, status: number): boolean =>
     status < CLIENT_ERROR_STATUS &&
     (discardedRequests.has(request) ||
       hidesAccessLinePath?.(parseRequestUrlOnce(request).pathname) === true)
   ```

3. In `getRequestScopedLogger`, add to the `log` object (keep the keys sorted: `debug`, `discard`, `error`, ...):

   ```ts
   discard: () => {
     discardedRequests.add(request)
   },
   ```

4. In `finishJob`, change `} else if (successLine) {` to `} else if (successLine && !discardedRequests.has(request)) {`.

Do not change anything else in the file.

**Verify**: `bun run typecheck` → exit 0. `cd packages/logixlysia && bun test __tests__/plugin/discard.test.ts` → all pass. If test 7, 8 or 9 fails on the wrap path, or 12 to 14 fail on a hook layout, STOP (see STOP conditions).

### Step 4: Nothing else moved

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin __tests__/sampling __tests__/ai __tests__/testing __tests__/integration` → 0 fail.

Commit: `feat(plugin): let a handler drop its request's final line with log.discard()` (source, the two test files).

### Step 5: API snapshots

The runtime-export snapshot in `__tests__/api/surface.test.ts` should not change (an interface member is not a runtime export). Another change in flight may add a snapshot of the names in `dist/*.d.ts`; it may or may not have merged when you run this.

Run `cd packages/logixlysia && bun run build && bun test __tests__/api`. If it passes, there is nothing to update. If a snapshot test fails, run `bun test --update-snapshots __tests__/api`, then `git diff -- __tests__/api/__snapshots__`. The only names the diff may add are `discard` (and nothing may be removed). If the diff shows any other name, STOP.

**Verify**: `cd packages/logixlysia && bun test __tests__/api` → 0 fail.

### Step 6: Docs, skill and changeset

Write in this repo's own terms; do not describe or name another library.

- `apps/docs/content/features/filtering.mdx`, section "Hiding the access line by path" (line 68). After the precedence list, add a short subsection `### Dropping one request's line` with a snippet:

  ```ts
  app.get('/poll', async ({ log }) => {
    const jobs = await nextJobs()
    if (jobs.length === 0) {
      log.discard()
    }
    return jobs
  })

  async function nextJobs(): Promise<string[]> {
    return []
  }
  ```

  and two or three sentences: `log.discard()` hides the final line of the request it is called in, with the same rule as `accessLine` (an error line, and an access line whose status is `400` or above, are kept; lines the handler wrote are kept; tail sampling still replays a buffered line). Then the limit: with `aot: false`, with the plugin inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line is written when the handler returns, so `discard()` from inside a generator handler's body or from a hook that runs after the plugin's own has no effect.
- `apps/docs/content/features/request-context.mdx`, section "### 1. Handler Context (`log`)" (line 77): one sentence listing `log.discard()` with a link to `/docs/features/filtering#dropping-one-requests-line`.
- `apps/docs/content/features/background-jobs.mdx`, section "## Failures only" (line 41): one sentence: calling `log.discard()` inside `fn` drops the success line of that run only, decided while the job runs; a run that throws still writes its error line.
- `apps/docs/content/api-reference.mdx:239-245`: add `discard: () => void` to the `RequestScopedLogger` block, and one sentence under it.
- `skills/logixlysia/SKILL.md`, section "## 14. Choosing what is logged" (line 437): one bullet for `log.discard()` with the same rule and the hook-path limit in one clause. Section "## 15. Background jobs" (line 466): half a sentence next to `successLine`.
- Create `.changeset/log-discard.md`:

  ```md
  ---
  'logixlysia': minor
  ---

  `log.discard()`, also on `useLogger()`, drops the final line of the current request when its status is below 400, or the success line of a `runJob` run. Error lines and lines the handler already wrote are still logged.
  ```

**Verify**: `cd packages/logixlysia && bun run build && cd ../../apps/docs && bun run typecheck` → exit 0. The reference library's name is the part of the migration page's file name after `migration-from-`. Check that no changed file gained it: `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main -- . | grep -i "$NAME"` → prints nothing.

Commit: `docs(filtering): document log.discard()` (docs, skill, changeset). If `bun run lint` asks for the changeset in the first commit, move it there instead.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- The 20 tests in Step 1, in `__tests__/plugin/discard.test.ts`, modelled on `__tests__/plugin/access-line-filter.test.ts` (capture transport, `buildApp`) and `__tests__/plugin/run-job.test.ts` (jobs). The hook-path tests run on four layouts, so the file reports more than 20 results.
- No test pins the hook-path limit (generator body, late hook). It is documented behaviour, not a promise.
- Existing suites in `__tests__/plugin`, `__tests__/sampling` and `__tests__/ai` guard the paths this change shares with `accessLine`.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "discard: () => void" packages/logixlysia/src/types/logger.ts` prints one line
- [ ] `grep -n "discardedRequests" packages/logixlysia/src/index.ts` prints 4 lines (declaration, `hidesAccessLine`, `log.discard`, `finishJob`)
- [ ] `cd packages/logixlysia && bun test __tests__/plugin/discard.test.ts` reports 0 fail and at least 20 pass
- [ ] `.changeset/log-discard.md` exists with `'logixlysia': minor`
- [ ] `cd apps/docs && bun run typecheck` exits 0 (after a build)
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts (the code has drifted).
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to require touching a file outside the in-scope list, or changing when the hook path writes its line.
- A wrap-path test among 7, 8 and 9 still writes a line after Step 3. The prototype dropped the line on all three; a difference means the wrap path changed since `8d8c7fa`.
- A hook-path test among 12 to 14 fails on one layout and passes on the others. Report the layout and the records you got.
- Test 19 shows the buffered `log.info` line missing: the change has altered sampling, which it must not.
- An existing test fails and the only way to make it pass is to change what it asserts.
- A test passes on Elysia 1.4 but you have reason to think it differs on Elysia 2 (for example, a route-local `afterHandle` on Elysia 2 runs in a different order). Do not gate it with `isElysia2` on a guess; report it, and the advisor checks the Elysia 2 CI job.
- An API snapshot diff shows a name other than `discard`.

## Maintenance notes

- `discardedRequests` is module-level, like `requestStarts` and `lineOwners`, because the instance that writes the line may not be the one whose `log` the handler holds. A new path that writes a final line must consult `hidesAccessLine` (or the set) as `finishRequest` and `finishJob` do.
- If the hook path ever moves its line to after the response (the deferred "hook path writes its line too early" finding), `discard()` from a generator body or a late hook starts working there too; update the limit paragraph in `filtering.mdx` and the skill.
- A later plan in this pass (253, `log.fork`) builds child job lines through `finishJob`; a fork's `log.discard()` will drop the fork's success line through the same check.
- A reviewer should check that `discard()` cannot hide any line whose status is 400 or above, and that `finalizeRequest` still runs for a discarded request.
