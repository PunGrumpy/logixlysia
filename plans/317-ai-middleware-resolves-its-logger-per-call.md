# Plan 317: `aiMiddleware` takes a function that returns the logger, so a model built once logs into each request

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- packages/logixlysia/src/ai.ts packages/logixlysia/__tests__/ai/middleware.test.ts apps/docs/content/integrations/ai.mdx skills/logixlysia/SKILL.md` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S–M
- **Risk**: LOW (a logger passed as today behaves exactly as today)
- **Depends on**: none. Plan 318 edits the same docs page (`integrations/ai.mdx`, the "Which line carries them" section); this plan edits other sections of it.
- **Category**: direction
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

`aiMiddleware(log)` binds the middleware to one request's logger, so the wrapped model has to be built inside every handler: `wrapLanguageModel({ model, middleware: aiMiddleware(log) })` per request. An app that keeps its models in a module (`export const model = wrapLanguageModel(...)`), which is how most AI SDK code is organised, cannot use the middleware at all: there is no request when the module loads.

After this plan `aiMiddleware` also accepts a function that returns the logger. The function runs at the start of every model call, so `aiMiddleware(useLogger)` on a module-level model records each call on the request that made it. Two requests in flight at once each get their own totals. Outside a request `useLogger()` returns its no-op logger, so a call from a script or a test records nothing and fails nothing.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**The middleware**, `src/ai.ts` (559 lines). The logger type (`:186`):

```ts
type AILog = Pick<RequestScopedLogger, 'info' | 'mergeContext' | 'warn'>
```

The factory and its export (`:453-559`, abridged; read the whole function before editing):

```ts
// src/ai.ts:453-475
const middlewareFor = (
  log: AILog,
  prices: Record<string, AIModelPrice> | undefined
): AIMiddleware => ({
  wrapGenerate: async ({ doGenerate, model }) => {
    const { result, startedAt } = await awaitRecordingFailure(
      log,
      model,
      doGenerate
    )
    recordCall(
      log,
      prices,
      model,
      result,
      toolCallNames(result.content),
      startedAt
    )
    return result
  },
  wrapStream: async ({ doStream, model }) => {
    const { result, startedAt } = await awaitRecordingFailure(
      log,
      model,
      doStream
    )
    // ... reads result.stream and calls recordCall / recordFailure with `log`
    //     when the stream settles (:478-545)
  }
})

// src/ai.ts:548-559
/**
 * Records every call of a wrapped AI SDK model on the request's log, streams
 * included: `wrapLanguageModel({ model, middleware: aiMiddleware(log) })`.
 * Pass `{ prices }` to add each call's cost as `costUsd`.
 *
 * Usage lands on the request's line. A call that finishes after that line was
 * written writes its own line.
 */
export const aiMiddleware = (
  log: AILog,
  options?: AIMiddlewareOptions
): AIMiddleware => middlewareFor(log, checkPrices(options?.prices))
```

Totals are kept per logger object (`totals.get(scope)` in `foldInto`, `:97-109`), so the logger a call resolves to is also the key its numbers are summed under. `useLogger()` inside a request returns the same object as the handler's `log` (the existing test `calls through log and useLogger count together`, `__tests__/ai/middleware.test.ts:259-271`, proves it).

`src/ai.ts` imports only `./context/line-settled`, `./context/request-logger` and types (`:1-3`). Keep it that way: `logixlysia/ai` "adds no dependency", and importing `./context/storage` would pull `node:async_hooks` into the subpath.

**`useLogger`**, `src/context/storage.ts:92-100`:

```ts
export const useLogger = <
  TFields extends object = LogFields
>(): RequestScopedLogger<TFields> => {
  const store = loggerStorage.getStore()
  if (!store) {
    warnOnceAboutFallback()
  }
  return (store ?? noopRequestLogger) as RequestScopedLogger<TFields>
}
```

It returns the current request's logger when the plugin runs with `useAsyncLocalStorage: true`, and a no-op logger otherwise. A prototype at `612274d5` confirmed that `aiMiddleware(useLogger)` type-checks against the widened parameter with no cast.

**Prototype at `612274d5`**: with the change in Step 2, a model built once at module level with `aiMiddleware(useLogger)`, called from two concurrent requests (`/a` one call, `/b` two calls), wrote `calls: 1` on `/a`'s line and `calls: 2` on `/b`'s; a call outside any request returned normally. `__tests__/ai` passed (76 pass) and `tsc` exited 0.

**Tests to model after**, `__tests__/ai/middleware.test.ts`: imports `:1-16` (`generateText`, `streamText`, `wrapLanguageModel` from `ai`; `MockLanguageModelV4`, `simulateReadableStream` from `ai/test`; `logixlysia`, `useLogger` from `../../src`); `mockModel()` `:41-60`; `capturingPlugin(useAsyncLocalStorage = false)` `:161-185`, which records `{ ai, level, message, method, status }` per line; `post(path)` `:187-188`; `mockLog()` `:197`.

**The docs**, `apps/docs/content/integrations/ai.mdx`: intro and first example `:6-20` (the model is wrapped inside the handler); `## Limits` `:148-152`, whose second bullet says `useLogger()` needs `useAsyncLocalStorage: true`. `skills/logixlysia/SKILL.md:493-510` describes `aiMiddleware(log)`. Docs code blocks are type-checked by the docs checker (`bun run check` runs it), so a snippet that does not compile fails the gate.

Repo conventions that apply here:

- CI pins Bun 1.3.14 and also runs the suite on Elysia 2 rc. Lint is Ultracite; never disable a rule or edit lint config. A callback parameter named `error` trips `promise(prefer-await-to-callbacks)`.
- Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`. Do not name it anywhere else: code, comments, tests, commits, the changeset, docs, PR text.

## Design

- The parameter becomes `log: AILog | (() => AILog)`. No new exported type: the API snapshots list export names and must not change.
- A function is called once at the start of each `wrapGenerate` and each `wrapStream` call. A stream keeps the logger it resolved for its whole life, so its usage lands on the request that started it.
- A function that throws, or returns something that is not an object, resolves to a local no-op `{ info() {}, mergeContext() {}, warn() {} }`. A logging failure must never fail the model call (the file's existing rule, see the `catch` comments in `recordCall` and `recordFailure`).
- A logger passed directly (`typeof log !== 'function'`) is used as it is, as today.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Focused tests | `cd packages/logixlysia && bun test __tests__/ai` | all pass |
| API snapshots | `cd packages/logixlysia && bun run build && bun test __tests__/api` | 0 fail, no snapshot written |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` (repo root) | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/ai.ts`
- `packages/logixlysia/__tests__/ai/middleware.test.ts`
- `apps/docs/content/integrations/ai.mdx` (intro and `## Limits`; not `## Which line carries them`, which plan 318 owns)
- `skills/logixlysia/SKILL.md` (the `aiMiddleware` paragraph at `:493`)
- `.changeset/ai-middleware-takes-a-logger-function.md` (create)

**Out of scope** (do NOT touch):

- `mergeAIMetrics` and its overloads.
- `src/context/storage.ts` and `useLogger` itself.
- Recording prompts, outputs, tool timing or embeddings: separate decisions, deferred in `plans/README.md`.
- The late `ai call finished` line: plan 318 changes when the access line of a streamed response is written.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p20b-317-ai-logger-resolver` from `origin/main`.
- Atomic Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `feat(adapters): send buffered entries before a script exits`.
- NO attribution of any kind: no `Co-Authored-By`, no "Generated with", no mention of AI agents, assistants, plans or plan numbers, in commits or PR text. (The AI SDK is the subject of this change; naming it is fine.)
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config. The failing tests go in the same commit as the change.
- Do not push and do not open a pull request unless your dispatcher tells you to. If you open one, open it ready for review with a `type(scope): subject` title.

## Steps

### Step 1: Write the failing tests

Add to `__tests__/ai/middleware.test.ts`, inside `describe('aiMiddleware', ...)`:

1. `a model built once with useLogger records each call on its own request` — at the top of the test (not inside a handler), `const shared = wrapLanguageModel({ middleware: aiMiddleware(useLogger), model: mockModel() })`. `capturingPlugin(true)`; an app with `.post('/a', async () => (await generateText({ model: shared, prompt: 'x' })).text)` and `.post('/b', ...)` whose handler calls `generateText` twice and returns `'ok'`. Run both with `Promise.all([app.handle(post('/a')), app.handle(post('/b'))])`. Expect two lines; the `/a` line (find it by `lines` order or add `url` to the capture if needed; do not change `capturingPlugin`'s existing fields) has `ai.calls` 1 and the `/b` line `ai.calls` 2, `ai.inputTokens` 24.
2. `a stream from a shared model lands on its request` — `shared` as above; a generator route `.post('/', async function* route() { const { textStream } = streamText({ model: shared, prompt: 'x' }); for await (const delta of textStream) { yield delta } })` with `capturingPlugin(true)`, as in the existing test `a generator route lands on the access line` (`:273-293`); read the body, `waitFor(() => lines.length > 0)`. Expect one line with `ai.calls` 1 and `ai.msToFirstChunk` above 0.
3. `a resolver is called on every model call` — `const resolve = mock(() => mockLog())`; `wrapLanguageModel({ middleware: aiMiddleware(resolve), model: mockModel() })`; two `generateText` calls outside any app. Expect `resolve` to have been called 2 times, and each returned log's `mergeContext` to have been called.
4. `a resolver that throws leaves the model call intact` — `aiMiddleware(() => { throw new Error('no logger') })`; `generateText` resolves with text `'hi'`.
5. `a resolver outside a request records nothing and fails nothing` — `aiMiddleware(useLogger)` with no app; `generateText` resolves with `'hi'`.
6. `a logger passed directly still works` is already covered by every existing test; add nothing for it.

Type note: `aiMiddleware(useLogger)` and `aiMiddleware(resolve)` must compile without a cast. If either needs one, that is a STOP condition.

**Verify**: `cd packages/logixlysia && bun test __tests__/ai/middleware.test.ts` → tests 1, 2 and 3 fail on today's source. Today the function is used as if it were a logger; `recordCall` swallows the `TypeError` from `log.mergeContext`, so 1 and 2 show no `ai` on the line and 3 shows 0 resolver calls. Tests 4 and 5 pass at runtime today, because nothing calls the function; they pin the no-throw contract after the change. `bun run typecheck` → fails with TS2345 on every `aiMiddleware(<function>)` call in the new tests, which is the compile-time half of the failure. Every existing test passes. Keep the failing names and the typecheck output for the report.

### Step 2: Resolve the logger per call

In `src/ai.ts`:

1. After `type AILog` (`:186`) add:

   ```ts
   /** A logger, or a function that returns the one for the current call. */
   type AILogSource = AILog | (() => AILog)

   const NO_LOG: AILog = {
     info: () => {},
     mergeContext: () => {},
     warn: () => {}
   }

   const resolveLog = (source: AILogSource): AILog => {
     if (typeof source !== 'function') {
       return source
     }
     try {
       const log = source()
       return typeof log === 'object' && log !== null ? log : NO_LOG
     } catch {
       // A logging failure must not fail the model call it observes.
       return NO_LOG
     }
   }
   ```

   `AILogSource` is not exported.

2. `middlewareFor(source: AILogSource, prices)`: make `const log = resolveLog(source)` the first statement of both `wrapGenerate` and `wrapStream`. The rest of each body is unchanged and keeps using `log`.
3. `aiMiddleware(log: AILogSource, options?)`. Update its JSDoc: add "Pass a function that returns the logger, such as `useLogger`, to build the model once: it runs at the start of each model call. With `useLogger`, set `useAsyncLocalStorage: true`."

**Verify**: `cd packages/logixlysia && bun test __tests__/ai` → 0 fail, the new tests included. `bun run typecheck` → exit 0. `cd packages/logixlysia && bun run build && bun test __tests__/api` → 0 fail and no `.snap` file changes (`git status --short packages/logixlysia/__tests__/api` prints nothing).

Commit: `feat(ai): let aiMiddleware take a function that returns the logger`. Body: a model wrapped once at module level had no request to log into; the function runs on every model call, so `aiMiddleware(useLogger)` records each call on the request that made it, and a stream keeps the logger it started with.

### Step 3: Docs and changeset

- `apps/docs/content/integrations/ai.mdx`, after the first example (`:20`), add a short section:

  ````md
  ### A model shared across requests

  To build the wrapped model once, pass `useLogger` instead of `log`. The middleware calls it at the start of every model call, so each call is recorded on the request that made it. It needs `useAsyncLocalStorage: true`.

  ```ts
  import { gateway, generateText, wrapLanguageModel } from 'ai'
  import { useLogger } from 'logixlysia'
  import { aiMiddleware } from 'logixlysia/ai'

  export const model = wrapLanguageModel({
    model: gateway('anthropic/claude-sonnet-4.5'),
    middleware: aiMiddleware(useLogger)
  })

  app.post('/summary', async () => {
    const { text } = await generateText({ model, prompt: 'Summarise this' })
    return text
  })
  ```

  Any function that returns a request's logger works the same way. Outside a request `useLogger()` returns a logger that writes nothing, so a call from a script records nothing and still succeeds.
  ````

  (The four-backtick fence is only for this plan; in the page, the `ts` block is a normal three-backtick block.)

- Same file, `## Limits`, second bullet: change to "`useLogger()`, called in a handler or passed to `aiMiddleware`, needs `useAsyncLocalStorage: true`. Without it `useLogger()` returns a no-op logger and nothing is recorded."
- `skills/logixlysia/SKILL.md:493`: add one sentence after the first: "`aiMiddleware(useLogger)` lets a model wrapped once at module level record each call on the request that made it (needs `useAsyncLocalStorage: true`)."
- Create `.changeset/ai-middleware-takes-a-logger-function.md`:

  ```md
  ---
  'logixlysia': minor
  ---

  `aiMiddleware` also takes a function that returns the logger, such as `useLogger`. It runs at the start of each model call, so a model wrapped once at module level records every call on the request that made it. A logger passed directly works as before.
  ```

**Verify**: `bun run lint` → exit 0. `bun run typecheck` → exit 0 (the docs snippets are compiled by `bun run check`; run it now if unsure). `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main -- . ':!apps/docs/content/comparison.mdx' ':!apps/docs/content/migration-from-*.mdx' | grep -i "$NAME"` → prints nothing.

Commit: `docs(ai): show a model shared across requests`.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Five tests in `__tests__/ai/middleware.test.ts` (Step 1). Tests 1-3 fail at runtime on `612274d5`'s `src/ai.ts`; all five fail its typecheck; all pass after Step 2. Prove it by running the focused file and `bun run typecheck` after Step 1 and listing what failed.
- Test 1 runs two requests concurrently, which is the case a module-level model exists for.
- The existing 70-odd AI tests pin that a directly passed logger is unchanged.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "log: AILogSource" packages/logixlysia/src/ai.ts` prints one line
- [ ] `grep -n "context/storage" packages/logixlysia/src/ai.ts` prints nothing
- [ ] `cd packages/logixlysia && bun test __tests__/ai` reports 0 fail, including the five new tests
- [ ] `git diff --name-only origin/main...HEAD -- packages/logixlysia/__tests__/api` prints nothing
- [ ] `.changeset/ai-middleware-takes-a-logger-function.md` exists with `'logixlysia': minor`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI agents, assistants or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- `aiMiddleware(useLogger)` needs a cast to compile, or the `LanguageModelMiddleware` assignment test (`fits LanguageModelMiddleware, whatever fields the log is typed with`, `:535`) stops compiling.
- Test 1 shows both requests' calls on one line: the resolver is not running per call, or `useLogger` is resolving outside the request's async context.
- An API snapshot changes.

## Maintenance notes

- The resolver runs once per model call, not once per chunk; a stream keeps its logger. If the AI SDK ever calls `wrapStream` outside the caller's async context (it does not in `ai` 7), `useLogger` would resolve to the no-op logger and record nothing; test 2 would catch it.
- A call made inside `runJob` or `log.fork` is recorded on that job's line, because both run their function inside a logger scope (`loggerStorage.run`, `src/index.ts`). A call from plain module code records nothing.
- Plan 318 holds the access line of a streamed UI response until its body ends; together the two make a module-level model on a `toUIMessageStreamResponse()` route write one line with its usage.
- A reviewer should check that `src/ai.ts` gained no runtime import.
