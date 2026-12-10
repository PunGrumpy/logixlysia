# Plan 253: `log.fork()` runs background work as a job linked to its request

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- packages/logixlysia/src/index.ts packages/logixlysia/src/types/logger.ts packages/logixlysia/src/context/storage.ts packages/logixlysia/__tests__/ai/middleware.test.ts apps/docs/content/features/background-jobs.mdx apps/docs/content/features/request-context.mdx apps/docs/content/api-reference.mdx apps/docs/content/configuration.mdx skills/logixlysia/SKILL.md` Plan 252 (`log.discard()`) changes `src/index.ts`, `src/types/logger.ts`, `src/context/storage.ts`, `__tests__/ai/middleware.test.ts` and several docs pages; those differences are expected. Anything else that does not match the excerpts below is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: plans/252-log-discard-drops-the-requests-final-line.md
- **Category**: direction
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

A handler often starts work it does not wait for: send the welcome email, warm a cache, call a webhook. Today the only way to log that work as a unit is `plugin.runJob(name, fn)`, and from inside a handler that has two problems. The job's line has no link to the request that started it, so in a log backend nobody can tell which signup sent which email. And on a serverless platform the job's `waitUntil` is called only when the job ends, after the response has gone out, so the platform may freeze the function before the job's logs are delivered.

Observed at `8d8c7fa` with the proof script in Step 1 (`requestId` on, `waitUntil` set, `runJob('send-email', ...)` started from a `GET /users/42` handler without awaiting it):

```
{"level":"INFO","message":"","meta":{"request":{"method":"GET","url":"http://localhost/users/42"},"status":200,"context":{"requestId":"aa09f52b-...","userId":"u1"},...}}
{"level":"INFO","message":"email sent","meta":{"request":{"method":"JOB","url":"http://logixlysia.local/send-email"},"context":{"requestId":"8ee9de23-..."},...}}
{"level":"INFO","message":"","meta":{"request":{"method":"JOB","url":"http://logixlysia.local/send-email"},"status":200,"context":{"requestId":"8ee9de23-..."},...}}
handler log keys: debug,error,info,mergeContext,warn
waitUntil called at 759
response 200 at 759
waitUntil promise settled
waitUntil called at 809
waitUntil promise settled
```

The job lines carry only their own `requestId`; the second `waitUntil` (the job's) is called 50 ms after the response. The reference library offers a request-scoped way to start such work with a link back to the request; users moving from it expect one.

After this plan, `log.fork(label, fn)` runs `fn` as a job (`JOB /<label>`, one final line, the same as `runJob`) whose lines carry `parentRequestId` when the parent has a request id, and `parentRequest: { method, path }` otherwise (request ids are off by default). `config.waitUntil`, when set, is called at once, while the handler is still running, with a promise that settles after the fork's line is flushed. The promise `fork` returns never rejects, so a fire-and-forget fork cannot crash the process. Inside `fn`, `useLogger()` returns the fork's logger.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`. Line numbers are at `8d8c7fa`, before plan 252; after 252 they move by a few lines. Find each symbol by name.

**Jobs.** `runJob` (`src/index.ts:917-952`) is the model for a fork:

```ts
// src/index.ts:933-951
    const request = syntheticRequest('JOB', name)
    const record = openRecord(request)
    try {
      openRequestScope(request, record, {})
    } catch (failure) {
      reportFormatError(failure, onSinkError)
    }
    const log = getRequestScopedLogger(request)
    let value: T
    try {
      value = await loggerStorage.run(log, () =>
        fn(log as RequestScopedLogger<TFields>)
      )
    } catch (error) {
      finishJob(request, record, SERVER_ERROR_STATUS, error)
      throw error
    }
    finishJob(request, record, DEFAULT_STATUS, undefined, successLine)
    return value
```

`runJob` validates its name first (`src/index.ts:922-926`) with this message style: `"logixlysia: runJob(name, fn) expects a non-empty job name first, e.g. plugin.runJob('nightly-sync', log => {})"`.

`syntheticRequest('JOB', name)` (`src/utils/synthetic-request.ts`) builds a `Request` for `http://logixlysia.local/<name>` with method `JOB` and marks it as a job. Path filters (`logFilter.include`/`exclude`, `accessLine`) do not apply to a job.

`finishJob` (`src/index.ts:896-915`; after plan 252 its success branch also checks `discardedRequests`) ends with `handOffFlush()`:

```ts
// src/index.ts:896-915 (before plan 252)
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

**Flushing for serverless.** `src/index.ts:486-508`:

```ts
  const flushWithinDeadline = async (timeoutMs: number): Promise<void> => {
    const deadline = startDeadline(timeoutMs)
    try {
      await flushAll(options, deadline.signal)
    } finally {
      deadline.dispose()
    }
  }
  const handOffFlush = (): void => {
    const waitUntil = options.config?.waitUntil
    if (!waitUntil) {
      return
    }
    try {
      waitUntil(
        flushWithinDeadline(
          options.config?.flushTimeoutMs ?? DEFAULT_FLUSH_TIMEOUT_MS
        )
      )
    } catch (error) {
      reportWaitUntilError(error, onSinkError)
    }
  }
```

`reportWaitUntilError` is defined at `src/index.ts:65`.

**Request ids and pinned context.** `openRequestScope` (`src/index.ts:626-648`) pins the request id when `config.requestId` is on:

```ts
    if (requestIdConfig) {
      const choice = chooseRequestId(request, setHeaders, requestIdConfig)
      contextStore.pinContext(request, { requestId: choice.id })
```

A pinned field is written into every line's `context` and later `mergeContext` calls cannot change it. `contextStore.getContext(request)` (`src/context/request-context.ts:115-118`) returns a copy of a request's accumulated context, pinned fields included. Request ids are off unless `config.requestId` is set (`src/middleware/request-id.ts`).

**The request-scoped logger.** `getRequestScopedLogger` (`src/index.ts:573-616`) builds one `log` per request per plugin instance; after plan 252 its object has `debug`, `discard`, `error`, `info`, `mergeContext`, `warn`. Handlers, `useLogger()` and `runJob` all get their logger from it. `useLogger()` (`src/context/storage.ts:52-60`) returns `loggerStorage.getStore()` or `noopRequestLogger`; `loggerStorage.run(log, ...)` makes `useLogger()` return `log` under it whatever `useAsyncLocalStorage` says.

**The public type** `RequestScopedLogger<TFields>` is in `src/types/logger.ts:95-107` (plus `discard` after plan 252). `noopRequestLogger` is in `src/context/storage.ts:11-17`. `__tests__/ai/middleware.test.ts:469-475` builds a `RequestScopedLogger` literal by hand and needs every new member.

**Behaviour a prototype of this plan produced at `8d8c7fa`** (Bun 1.4.5, Elysia 1.4.32; columns are level, line, status, message, context):

```
--- requestId: true
["INFO","GET /users/42",200,"",{"requestId":"0154b1b4-..."}]
["INFO","JOB /send-email","-","email sent",{"requestId":"8bfb3704-...","parentRequestId":"0154b1b4-...","via":"useLogger"}]
["INFO","JOB /send-email",200,"",{"requestId":"8bfb3704-...","parentRequestId":"0154b1b4-...","via":"useLogger"}]
["ERROR","JOB /boom",500,"smtp down",{"requestId":"10c0d1dd-...","parentRequestId":"8693c743-..."}]
["INFO","JOB /from-hidden",200,"",{"requestId":"9fb8f959-...","parentRequestId":"41bae720-..."}]
--- requestId: false
["INFO","GET /users/42",200,"",null]
["INFO","JOB /send-email",200,"",{"parentRequest":{"method":"GET","path":"/users/42"},"via":"useLogger"}]
["ERROR","JOB /boom",500,"smtp down",{"parentRequest":{"method":"GET","path":"/fail"}}]
```

`via: 'useLogger'` was merged by a helper calling `useLogger()` inside `fn`. `/from-hidden` was forked from a route excluded by `logFilter.exclude`: the parent wrote nothing, the fork wrote its line (a job is not path-filtered). The fork's `waitUntil` was called before the response; the promise settled after the fork resolved.

Repo conventions that apply here:

- Bun 1.3.14 workspaces. The published package is `packages/logixlysia`.
- Tests use `bun:test` in `packages/logixlysia/__tests__/<area>/*.test.ts`. Assert what a user observes (records a transport receives, lines written, values returned), not internal calls. Use `createMemoryTransport` from `../../src/testing` or a capture transport as in `__tests__/plugin/access-line-filter.test.ts:17-25`. Use `waitFor` from `__tests__/_helpers/wait-for.ts` before a positive assertion on a line written after the response, not a fixed sleep. `__tests__/plugin/wait-until.test.ts` shows how to capture `waitUntil` promises; `__tests__/plugin/run-job.test.ts` shows job tests.
- Lint is Ultracite (oxlint + oxfmt). Rules that bite here: `typescript/no-floating-promises` (call a fire-and-forget fork as `void log.fork(...)`; `no-void` allows `void` as a statement), `require-await` (an `async` function must contain an `await`), `promise/always-return`, and oxlint 1.97.0 rejects `.then(a, b)` and a `.then` callback that returns nothing, in tests too. Use `async` helpers instead of `.then`. `no-console` is off (`src/utils/report.ts` calls `console.error`). Lint rules are never disabled and the lint config is never edited to pass. Comments only for a non-obvious why.
- `no-use-before-define` is configured with `{ variables: false }`: a closure may refer to a `const` declared later in the enclosing function, which this plan relies on (`log.fork` in `getRequestScopedLogger` calls `forkJob`, declared after `runJob`).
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

- `packages/logixlysia/src/index.ts` (`getRequestScopedLogger`, `finishJob`, and new `parentLink`, `runForked`, `flushAfter`, `forkJob` next to `runJob`)
- `packages/logixlysia/src/types/logger.ts` (`RequestScopedLogger`)
- `packages/logixlysia/src/context/storage.ts` (`noopRequestLogger`, and a label/function check both loggers share)
- `packages/logixlysia/__tests__/plugin/fork.test.ts` (create)
- `packages/logixlysia/__tests__/ai/middleware.test.ts` (one line in the test at 468-475)
- `packages/logixlysia/__tests__/api/__snapshots__/*` (only if a snapshot test fails, see Step 6)
- `apps/docs/content/features/background-jobs.mdx`, `apps/docs/content/features/request-context.mdx`, `apps/docs/content/api-reference.mdx`, `apps/docs/content/configuration.mdx` (the `waitUntil` entry only)
- `skills/logixlysia/SKILL.md`
- `.changeset/log-fork.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `runJob`'s behaviour and signature. A fork reuses its building blocks; `runJob` itself is unchanged.
- Copying the parent's context into the fork. Only the link fields are added; a user who wants `userId` on the fork merges it.
- Cancelling a fork, limiting how many run at once, or a timeout for `fn`.
- Socket handlers (`src/websocket/`): their `log` gains `fork` through the shared type, but no socket-specific behaviour or test is added.
- `apps/docs/content/comparison.mdx` and the migration page: at `8d8c7fa` neither has a row saying this library lacks linked background work (`grep -n -i "fork\|background" apps/docs/content/comparison.mdx apps/docs/content/migration-from-*.mdx` shows none), so neither changes.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config files.

## Git workflow

- Branch `improve/p18b-253-log-fork` created from `origin/main` (`git switch -c improve/p18b-253-log-fork origin/main`) once plan 252 has merged. Check: `git show origin/main:packages/logixlysia/src/types/logger.ts | grep -c "discard"` prints at least `1`. If it prints `0` and your dispatcher did not name the plan-252 branch as your base, STOP. If the dispatcher named that branch, create your branch from it instead.
- Conventional Commits, one commit per logical unit, and NO attribution trailers of any kind (no `Co-Authored-By`, no "Generated with" line). Example subject from this repo: `feat(datadog): send trace and span ids at the top level`. Lower-case after the colon; the body, in plain prose wrapped at 72 columns, says why.
- No mention of AI, agents, assistants, plans or plan numbers in any commit, file or changeset.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- The executor does not push and does not open a pull request; the advisor does. The executor does not edit `plans/`.

## Steps

### Step 1: Record the "before" with the proof script

Save this script **outside the worktree** (for example in your session's scratch directory) as `fork-proof.ts`. Never add it to the repository. It imports the worktree's source by absolute path, so the plugin and the script share one Elysia module.

```ts
// Usage: REPO=/absolute/path/to/worktree bun fork-proof.ts
const REPO = process.env.REPO
if (!REPO) {
  throw new Error('set REPO to the worktree root')
}
const { Elysia } = await import(`${REPO}/node_modules/elysia/dist/index.mjs`)
const { default: logixlysia } = await import(`${REPO}/packages/logixlysia/src/index.ts`)
const { createMemoryTransport } = await import(`${REPO}/packages/logixlysia/src/testing.ts`)

const memory = createMemoryTransport()
const events: string[] = []
const plugin = logixlysia({
  config: {
    disableInternalLogger: true,
    requestId: {},
    transports: [memory],
    useTransportsOnly: true,
    waitUntil: async (promise: Promise<void>) => {
      events.push(`waitUntil called at ${performance.now().toFixed(0)}`)
      await promise
      events.push('waitUntil promise settled')
    }
  }
})
const sendEmail = async (log: { info: (message: string) => void }) => {
  await new Promise(resolve => setTimeout(resolve, 50))
  log.info('email sent')
}
const app = new Elysia().use(plugin).get('/users/:id', ({ log }) => {
  log.mergeContext({ userId: 'u1' })
  events.push(`handler log keys: ${Object.keys(log).join(',')}`)
  if ('fork' in log) {
    void log.fork('send-email', sendEmail)
  } else {
    void plugin.runJob('send-email', sendEmail)
  }
  return 'ok'
})
const response = await app.handle(new Request('http://localhost/users/42?x=1'))
events.push(`response ${response.status} at ${performance.now().toFixed(0)}`)
await new Promise(resolve => setTimeout(resolve, 150))
for (const record of memory.records) {
  console.log(JSON.stringify({ level: record.level, message: record.message, meta: record.meta }))
}
console.log(events.join('\n'))
```

If `createMemoryTransport`'s records are not on `.records`, read `src/testing.ts` and adjust the loop; change nothing else.

**Verify**: `REPO=$(git rev-parse --show-toplevel) bun <scratch>/fork-proof.ts` → three records; both `JOB` records have a `context` with only `requestId` (no `parentRequestId`); `handler log keys` lists `debug,discard,error,info,mergeContext,warn` (after plan 252) and no `fork`; the second `waitUntil called` line comes after `response 200`. Keep this output for your report.

### Step 2: Write the failing tests

Create `__tests__/plugin/fork.test.ts`. Use `createMemoryTransport()` and a config with `disableFileLogging: true`, `disableInternalLogger: true`, `transports: [memory]`, as in plan 252's `__tests__/plugin/discard.test.ts` (it exists on your base). Find a fork's records by `record.meta.request.method === 'JOB'` and the URL ending in `/<label>`. Wherever a test forks without awaiting, write `void log.fork(...)`.

1. `a fork writes one JOB line when fn settles` — handler `void log.fork('send-email', async child => { await sleep(5); child.mergeContext({ to: 'a' }) })`. `waitFor` the fork's record. Expect level `INFO`, method `JOB`, URL `http://logixlysia.local/send-email`, status 200, `context.to === 'a'`.
2. `the request's line does not wait for the fork` — `fn` awaits a promise the test resolves later (`Promise.withResolvers<void>()`). After `app.handle` resolves, `waitFor` the parent's record, then assert there is no fork record yet. Resolve the gate; `waitFor` the fork record.
3. `with request ids on, the fork's lines carry parentRequestId` — `requestId: {}` in config. The fork writes `child.info('step')` and returns. Expect the fork's `step` line and its final line to both have `context.parentRequestId` equal to the parent record's `context.requestId`, and their own `context.requestId` to be a different string.
4. `with request ids off, the fork's line carries the parent's method and path` — request `GET /users/42?x=1`. Expect `context.parentRequest` to equal `{ method: 'GET', path: '/users/42' }` (no query string) and no `parentRequestId` key.
5. `useLogger() inside fn returns the fork's logger` — no `useAsyncLocalStorage`. `fn` awaits a timer then calls a module-level helper that does `useLogger().mergeContext({ via: 'useLogger' })` (import `useLogger` from `../../src`). Expect the fork record's `context.via === 'useLogger'` and no `via` on the parent record.
6. `the handler keeps its own logger after a fork` — `useAsyncLocalStorage: true`. After `void log.fork('side', async () => { await sleep(1) })`, the handler calls `useLogger().mergeContext({ parentOnly: true })`. Expect the parent record to have `parentOnly` and the fork record not.
7. `a fork that throws writes an ERROR line and its promise resolves` — the handler does `const result = await log.fork('boom', () => { throw new Error('smtp down') })` and returns `String(result)`. Expect response 200 with body `undefined`; the fork record is `ERROR`, status 500, error message `smtp down`; the parent record is `INFO` 200.
8. `a fork whose async fn rejects writes an ERROR line and its promise resolves` — same, with `async () => { await sleep(1); throw new Error('later') }`.
9. `waitUntil is called when the fork starts, with a promise that settles after the fork's line` — config `waitUntil: promise => { promises.push(promise) }`. The handler does `void log.fork('slow', () => gate.promise)` then returns `String(promises.length)`. Expect the body to be `'1'` (the fork's `waitUntil` was called before the handler returned; the parent's comes after the response). Resolve the gate, `await Promise.all(promises)`, then, without `waitFor`, expect the fork's record to exist.
10. `a fork's discard() drops its success line` — `void log.fork('quiet', child => { child.discard() })`. `waitFor` the parent's record, then a 20 ms `sleep`; expect no fork record.
11. `a fork from an excluded route still writes its line` — `logFilter: { exclude: ['/health'] }`; `GET /health` forks `'probe'`. Expect no parent record and one fork record.
12. `fork validates its arguments at once` — inside `plugin.runJob('check', log => { ... })`: `expect(() => log.fork('', () => {})).toThrow(TypeError)` and `expect(() => log.fork('x', 'not a function' as never)).toThrow(TypeError)`.
13. `a fork from a job links to the job` — request ids off; `await plugin.runJob('nightly', async log => { await log.fork('step', () => {}) })`. Expect the `step` record's `context.parentRequest` to equal `{ method: 'JOB', path: '/nightly' }`.
14. `a fork on the hook path links to its request` — `new Elysia({ aot: false })`, request ids off; same as test 4.
15. `autoRedact masks the parent's path on the fork's line` — `autoRedact: true`, request `GET /users/ada@x.io`, route `/users/:email`. Expect `JSON.stringify(forkRecord)` not to contain `ada@x.io`.
16. `useLogger().fork outside a request runs fn and resolves` — at test level, `await useLogger().fork('outside', log => { log.info('nothing') })` resolves to `undefined`, and `fn` was called (set a flag).
17. `useLogger().fork outside a request reports a thrown error and resolves` — with `spyConsole(['error', 'warn'])` from `__tests__/_helpers/console.ts` (restore in `finally`): `await useLogger().fork('outside', () => { throw new Error('lost') })` resolves; `spies.error` was called once with a message containing `fork` and the error.

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin/fork.test.ts` → fails (type or runtime error on `fork`).

### Step 3: Add `fork` to the type and the no-op logger

1. `src/types/logger.ts`, in `RequestScopedLogger`, in alphabetical position (after `error`, before `info`):

   ```ts
   /**
    * Runs `fn` as a job linked to this request: its lines carry
    * `parentRequestId`, or `parentRequest` when request ids are off, and it
    * writes one final `JOB` line when `fn` settles. Resolves then; never
    * rejects. `config.waitUntil` is called at once.
    */
   fork: (
     label: string,
     fn: (log: RequestScopedLogger<TFields>) => unknown
   ) => Promise<void>
   ```

2. `src/context/storage.ts`:
   - Export a check both loggers use, so the messages match:

     ```ts
     export const assertForkArguments = (label: unknown, fn: unknown): void => {
       if (typeof label !== 'string' || label.length === 0) {
         throw new TypeError(
           "logixlysia: log.fork(label, fn) expects a non-empty label first, e.g. log.fork('send-email', async log => {})"
         )
       }
       if (typeof fn !== 'function') {
         throw new TypeError(
           "logixlysia: log.fork(label, fn) expects a function second, e.g. log.fork('send-email', async log => {})"
         )
       }
     }
     ```

   - Add `fork` to `noopRequestLogger`. It checks its arguments synchronously, runs `fn(noopRequestLogger)`, and returns a promise that never rejects; a thrown or rejected `fn` is printed with `console.error('[logixlysia] log.fork() outside a request failed:', error)`. Put the async part in a named `async` function that `await`s `fn`, so `require-await` holds and the argument check stays synchronous:

     ```ts
     const runOutsideRequest = async (
       fn: (log: RequestScopedLogger) => unknown
     ): Promise<void> => {
       try {
         await fn(noopRequestLogger)
       } catch (error) {
         console.error('[logixlysia] log.fork() outside a request failed:', error)
       }
     }
     ```

     and in the object: `fork: (label, fn) => { assertForkArguments(label, fn); return runOutsideRequest(fn) },`.
3. `__tests__/ai/middleware.test.ts:469-475`: add `fork: mock(),` to the object literal.

**Verify**: `bun run typecheck` → fails only in `src/index.ts` (the `log` object in `getRequestScopedLogger` lacks `fork`). If another file reports an error, STOP.

### Step 4: Implement the fork

In `src/index.ts`:

1. `finishJob`: add a last parameter `handOff = true`, and replace the final `handOffFlush()` with `if (handOff) { handOffFlush() }`. `runJob`'s calls do not change.
2. After `runJob`, add:

   ```ts
   const parentLink = (parent: Request): Record<string, unknown> => {
     const { requestId } = contextStore.getContext(parent)
     return typeof requestId === 'string'
       ? { parentRequestId: requestId }
       : {
           parentRequest: {
             method: parent.method,
             path: parseRequestUrlOnce(parent).pathname
           }
         }
   }

   const runForked = async (
     request: Request,
     record: RequestRecord,
     fn: (log: RequestScopedLogger) => unknown
   ): Promise<void> => {
     const log = getRequestScopedLogger(request)
     try {
       await loggerStorage.run(log, () => fn(log))
     } catch (error) {
       finishJob(request, record, SERVER_ERROR_STATUS, error, true, false)
       return
     }
     finishJob(request, record, DEFAULT_STATUS, undefined, true, false)
   }

   const flushAfter = async (lifetime: Promise<void>): Promise<void> => {
     await lifetime
     await flushWithinDeadline(
       options.config?.flushTimeoutMs ?? DEFAULT_FLUSH_TIMEOUT_MS
     )
   }

   const forkJob = (
     parent: Request,
     label: string,
     fn: (log: RequestScopedLogger) => unknown
   ): Promise<void> => {
     assertForkArguments(label, fn)
     const request = syntheticRequest('JOB', label)
     const record = openRecord(request)
     try {
       openRequestScope(request, record, {})
     } catch (failure) {
       reportFormatError(failure, onSinkError)
     }
     contextStore.pinContext(request, parentLink(parent))
     const lifetime = runForked(request, record, fn)
     const waitUntil = options.config?.waitUntil
     if (waitUntil) {
       try {
         waitUntil(flushAfter(lifetime))
       } catch (error) {
         reportWaitUntilError(error, onSinkError)
       }
     }
     return lifetime
   }
   ```

   Import `assertForkArguments` from `./context/storage` alongside the existing imports from that module. Check the names `contextStore`, `parseRequestUrlOnce`, `SERVER_ERROR_STATUS`, `DEFAULT_STATUS`, `loggerStorage`, `RequestRecord` against the file: they exist at `8d8c7fa`. Keep `waitUntil` called synchronously inside `forkJob`; do not move it into `runForked`.

   Why `handOff` is `false`: the fork already handed `waitUntil` a promise that flushes after it; a second hand-off at the end would be the late call this plan removes.
3. In `getRequestScopedLogger`, add to the `log` object (sorted between `error` and `info`): `fork: (label, fn) => forkJob(request, label, fn),`.

**Verify**: `bun run typecheck` → exit 0. `bun run lint` → exit 0 apart from the changeset check (no changeset yet). `cd packages/logixlysia && bun test __tests__/plugin/fork.test.ts` → all pass.

### Step 5: Nothing else moved, and the "after"

**Verify**:
- `cd packages/logixlysia && bun test __tests__/plugin __tests__/sampling __tests__/ai __tests__/testing __tests__/integration` → 0 fail.
- `REPO=$(git rev-parse --show-toplevel) bun <scratch>/fork-proof.ts` → `handler log keys` now lists `fork`; both `JOB` records have `context.parentRequestId` equal to the `GET` record's `context.requestId`; the first `waitUntil called` line comes before `response 200`. Put the before and after outputs in your report.

Commit: `feat(plugin): run background work linked to its request with log.fork()` (source, tests).

### Step 6: API snapshots

The runtime-export snapshot in `__tests__/api/surface.test.ts` should not change (no new runtime export from the package root; `assertForkArguments` is internal and must not be re-exported from `src/index.ts`). Another change in flight may add a snapshot of the names in `dist/*.d.ts`; it may or may not have merged.

Run `cd packages/logixlysia && bun run build && bun test __tests__/api`. If a snapshot test fails, run `bun test --update-snapshots __tests__/api` and `git diff -- __tests__/api/__snapshots__`. The only name the diff may add is `fork`; nothing may be removed. Any other name: STOP.

**Verify**: `cd packages/logixlysia && bun test __tests__/api` → 0 fail.

### Step 7: Docs, skill and changeset

Write in this repo's own terms; do not describe or name another library.

- `apps/docs/content/features/background-jobs.mdx`: a new section `## From a request` after `## Inside helpers` (line 57). Snippet:

  ```ts
  app.post('/signup', ({ log }) => {
    void log.fork('welcome-email', async child => {
      await sendToService('welcome')
      child.mergeContext({ sent: true })
    })
    return 'ok'
  })
  ```

  Then: the fork is a job (`JOB /welcome-email`, one final line, status 200 or 500); its lines carry `parentRequestId` when request ids are on, and `parentRequest` (`method`, `path` without the query) otherwise; `useLogger()` inside `fn` returns the fork's logger; `fn` starts at once and runs up to its first `await` before `fork` returns, so put slow synchronous work behind an `await`; the handler does not wait for it and the request's line is written without it; the promise resolves when the fork's line is written and never rejects, so `void` it or `await` it; `config.waitUntil` is called as soon as the fork starts; path filters do not apply to it, as to any job; an empty label or a missing function throws a `TypeError` at the call.
- `apps/docs/content/features/request-context.mdx`, section "### 1. Handler Context (`log`)": one sentence listing `log.fork()` with a link to `/docs/features/background-jobs#from-a-request`.
- `apps/docs/content/configuration.mdx`, the `waitUntil` entry: one sentence: a `log.fork()` hands `waitUntil` a promise when it starts, which settles once the fork's line is flushed.
- `apps/docs/content/api-reference.mdx`: add the `fork` member to the `RequestScopedLogger` block (near line 239) and one sentence under it.
- `skills/logixlysia/SKILL.md`: under "## 15. Background jobs" (line 466) a short paragraph and the snippet above; under "### Serverless delivery" (line 251) half a sentence that forks hand `waitUntil` their promise at once.
- Create `.changeset/log-fork.md`:

  ```md
  ---
  'logixlysia': minor
  ---

  `log.fork(label, fn)` runs background work from a handler as a job whose lines carry `parentRequestId`, or the parent's method and path when request ids are off. Its promise never rejects, and `waitUntil` is called as soon as the fork starts, so serverless platforms keep the function alive until the fork's logs are sent.
  ```

**Verify**: `cd packages/logixlysia && bun run build && cd ../../apps/docs && bun run typecheck` → exit 0. The reference library's name is the part of the migration page's file name after `migration-from-`: `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main -- . | grep -i "$NAME"` → prints nothing.

Commit: `docs(background-jobs): document log.fork()` (docs, skill, changeset). If `bun run lint` asks for the changeset in the first commit, move it there instead.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed. The proof script is not in the worktree.

## Test plan

- The 17 tests in Step 2, in `__tests__/plugin/fork.test.ts`, modelled on `__tests__/plugin/run-job.test.ts` (jobs) and `__tests__/plugin/wait-until.test.ts` (capturing `waitUntil` promises).
- The proof script, before and after, in the report.
- Existing suites in `__tests__/plugin`, `__tests__/sampling` and `__tests__/ai` guard `runJob`, `finishJob` and the request scope.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "fork: (" packages/logixlysia/src/types/logger.ts` prints one line
- [ ] `grep -n "handOff = true" packages/logixlysia/src/index.ts` prints one line
- [ ] `grep -c "assertForkArguments" packages/logixlysia/src/index.ts` prints `2` (the import and the call in `forkJob`; it is not re-exported)
- [ ] `cd packages/logixlysia && bun test __tests__/plugin/fork.test.ts` reports 0 fail and at least 17 pass
- [ ] `.changeset/log-fork.md` exists with `'logixlysia': minor`
- [ ] `cd apps/docs && bun run typecheck` exits 0 (after a build)
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts beyond plan 252's changes (the code has drifted).
- Plan 252 is not on your base (see Git workflow).
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to require touching a file outside the in-scope list, or changing `runJob`'s behaviour.
- Test 9 shows the fork's `waitUntil` called after the response, or test 2 shows the parent's line waiting for the fork.
- Test 3 shows a fork's own `requestId` equal to the parent's: `openRequestScope` reused the parent's id, which would merge two units in a log backend.
- Test 15 finds the raw email on the fork's line. The parent's path is a context value and `autoRedact` should mask it; report what the line held and do not drop or rewrite the path yourself.
- `bun run lint` reports `no-use-before-define` for `forkJob` inside `getRequestScopedLogger`. Do not reorder functions to dodge it; report the message.
- An existing test fails and the only way to make it pass is to change what it asserts.
- An API snapshot diff shows a name other than `fork`.

## Maintenance notes

- `finishJob` now has two booleans (`successLine`, `handOff`). A third would call for an options object.
- A fork is a job: sampling, path filters and `discard()` treat it exactly as `runJob`. If jobs ever become path-filtered, decide whether a fork follows its parent's filter.
- The link fields are pinned, so a fork's `mergeContext({ parentRequestId: ... })` cannot overwrite them.
- A future request-scoped option (for example per-request sampling decided by the parent) does not reach the fork; a reviewer should confirm the docs do not suggest it does.
- A reviewer should check that `fork` never rejects (tests 7, 8, 17) and that `waitUntil` is called synchronously (test 9).
