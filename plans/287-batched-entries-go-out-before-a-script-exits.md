# Plan 287: A script that ends with log entries still buffered sends them before it exits

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters/shared.test.ts apps/docs/content/adapters/overview.mdx apps/docs/content/features/background-jobs.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: MED
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

Every HTTP adapter (Axiom, Better Stack, ClickHouse, Datadog, HyperDX, Loki, OTLP, PostHog, Sentry, the generic HTTP transport) buffers entries and sends them when the batch is full or when an interval timer fires. The timer is `unref`'d so it never keeps a process alive. In a script, a cron job or a queue worker that finishes, the event loop empties before the timer fires, and the last partial batch is never sent. The docs work around it by telling every script to end with `try { ... } finally { await flushLogixlysia(options) }`; a script that forgets loses its last lines silently, which are usually the ones that say how the job ended.

After this plan each batch queue that holds entries waiting on its timer is flushed from one shared `process.once('beforeExit')` listener, the hook Node and Bun emit when the event loop empties on its own. The flush closes the queue with a 5 s deadline, so a backend that does not answer delays the exit by at most about five seconds and its entries are reported through `onDropped` as `closed`. This is not a signal handler, so the documented rule that signals belong to the application stays true. `process.exit()`, a signal without a handler, `SIGKILL` and a crash still skip it, and the docs keep saying to call `flushLogixlysia` for those.

Judgment call, made by the planner: the audit suggested bounding the exit flush by the plugin's `flushTimeoutMs`. The batch queue does not know the plugin's options (an adapter can be used without the plugin), so the bound is a fixed 5000 ms, the same as the default `flushTimeoutMs` (`src/index.ts:417`). The exit flush uses the queue's `close` with a deadline rather than `flush`, because only `close` aborts a request in flight at the deadline; a `flush` with a deadline returns but leaves the request (default `timeout` 5000 ms, 2 retries) holding the process open.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**Observed at `1f3f0d3`**: a script that creates `logixlysia({ config: { transports: [createBetterStackTransport({ sourceToken: 'x', endpoint: 'http://localhost:47123' })], useTransportsOnly: true } })`, runs one `runJob`, and returns without `flushLogixlysia` made 0 requests to a local sink. The same with the built `dist/better-stack.js` under Node 26: 0 requests. `process.once('beforeExit', async () => { await <50 ms timer>; console.log('done') })` ran its async work to the end under Bun 1.4.5 and Node 26 before the process exited. `bun test` does not emit `beforeExit` (checked under Bun 1.4.5), so the listener cannot fire inside the test runner; tests must run a child process.

A prototype of Step 2 at `1f3f0d3`: the script above made 1 request (Bun, and Node with the built `dist`); a transport pointed at an address that never answers (`timeout: 60000`) exited after 5.1 s with `onDropped({ count: 1, reason: 'closed' })` and `onError` "close gave up on 1 entries at its deadline"; `__tests__/adapters` and `__tests__/plugin/shutdown-deadline.test.ts` passed (484 pass, 0 fail).

**The batch queue**, `src/adapters/shared.ts:655-1000`, `createBatchQueue`. Every adapter's transport is built on it through `createAdapterTransport` (`:1066`, the queue at `:1157`). The relevant parts:

```ts
// src/adapters/shared.ts:870-889
  const drain = (signal?: AbortSignal): Promise<void> => {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
    return drainUntil(accepted, signal)
  }

  const flushFromTimer = async (): Promise<void> => {
    try {
      await drain()
    } catch (error) {
      report(error)
    }
  }

  const armTimer = (): void => {
    timer = setTimeout(flushFromTimer, input.flushIntervalMs)
    timer.unref?.()
  }
```

`armTimer` runs when an entry is pushed and no timer is set (`push`, `:990-994`), and again when a `flush` that stopped at its deadline left entries behind (`:891-902`). So "a timer is armed" means exactly "entries wait on the unref'd timer". `drain` clears the timer and sends everything accepted so far.

```ts
// src/adapters/shared.ts:927-934 (start of close)
  const close = async (options?: { signal?: AbortSignal }): Promise<void> => {
    closed = true
    const signal = options?.signal
    let lost = 0
    // Gives up in the turn the deadline passes, before a response that
    // lands in that turn can end the batch.
    const giveUp = (): void => {
      lost = abandon()
    }
```

`close({ signal })` drains; when `signal` aborts it calls `abandon()` (`:909-925`), which drops what is left, aborts the request in flight through the queue's `closing` controller, calls `onDropped` with `reason: 'closed'`, and `close` then throws `transportError(name, 'close gave up on N entries at its deadline')`. `report` (from `createQueueReporter`, `:617`) sends an error to the adapter's `onError` or, without one, to stderr, rate-limited. `close` and `flush` run through `awaited` (`:760-767`), which keeps a retry's backoff timer referenced while someone awaits.

**Lint**: `no-use-before-define` is on with `{ variables: false }` (from `ultracite/oxlint/core`), so a `const` may be referenced inside a function body declared above it, as `drain` and `drainUntil` already do.

**The docs this changes.**

- `apps/docs/content/features/background-jobs.mdx:98-117`, section `## Scripts`: "A script exits as soon as the job returns, and a batching transport has no other chance to send. End the script with `flushLogixlysia` ..." followed by a `try/finally` example and a paragraph on `{ close: true, timeoutMs }`.
- `apps/docs/content/adapters/overview.mdx:146-156`, section `## Graceful Shutdown`, the list "What that does not cover": `SIGKILL`, or a crash; "A process that exits without calling `app.stop()`, including a bare `SIGINT` with no handler."; a frozen serverless function. Then (`:156`) "Signals are yours to handle, because a library that installs its own handlers fights the rest of your process."

**Tests to model after**, `__tests__/adapters/shared.test.ts:1019-1078`: two tests that run a script with `spawnSync(['bun', '-e', script], { cwd: packageRoot })` (`packageRoot` and `MAX_EXIT_MS = 5000` at `:30-31`), importing `./src/adapters/shared`, with a `Bun.serve({ port: 0 })` sink that is `unref()`'d, and assert on `stdout`, `exitCode` and elapsed time. The second (`:1044-1078`) uses `createHttpTransport({ body, headers: {}, name: 'test', options: { flushIntervalMs: 60_000, retries: 1 }, url })`.

Repo conventions that apply here:

- CI pins Bun 1.3.14 (root `package.json` `packageManager`) and runs the suite there; the Elysia `rc` leg runs Bun 1.4.5. The package promises Node `>=22` (`packages/logixlysia/package.json` `engines`).
- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts` | all pass |
| Adapter suites | `cd packages/logixlysia && bun test __tests__/adapters __tests__/plugin/shutdown-deadline.test.ts __tests__/plugin/shutdown.test.ts` | 0 fail |
| Build | `cd packages/logixlysia && bun run build` | exit 0, `dist/` written |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/adapters/shared.ts` (module-level exit flush, and `createBatchQueue`'s `drain`, `armTimer` and one new function)
- `packages/logixlysia/__tests__/adapters/shared.test.ts`
- `apps/docs/content/features/background-jobs.mdx` (section `## Scripts`)
- `apps/docs/content/adapters/overview.mdx` (section `## Graceful Shutdown`, the "does not cover" list)
- `.changeset/flush-batches-before-exit.md` (create)

**Out of scope** (do NOT touch):

- Signal handlers (`SIGINT`, `SIGTERM`) and `process.on('exit')`: the app owns signals, and `exit` cannot run async work.
- `flushLogixlysia`, the plugin's `onStop`, `flushTimeoutMs` (`src/index.ts`).
- The file sink and custom transports; the redaction wrapper (`src/desertant.ts`) has its own queue.
- `postWithRetry` and the rule that a background retry does not hold a process open (`shared.test.ts:1019-1042` must keep passing).
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p19b-287-flush-before-exit` from `origin/main`.
- Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `fix(desertant): report each failure kind without the error's content`. NO attribution trailers of any kind and no mention of AI, agents, plans or plan numbers.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config. The failing tests go in the same commit as the change.
- Do not push and do not open a pull request.

## Steps

### Step 1: Write the failing tests

Add to `__tests__/adapters/shared.test.ts`, next to the tests at 1019-1078 and in the same style (`spawnSync(['bun', '-e', script], { cwd: packageRoot })`, a `10_000` or larger test timeout):

1. `a script that ends with entries buffered sends them before it exits` — script: an `unref()`'d `Bun.serve({ port: 0, fetch })` sink that counts requests; `createHttpTransport({ body: entries => JSON.stringify(entries), headers: {}, name: 'test', options: { flushIntervalMs: 60_000 }, url })`; `transport.log('INFO', 'hello', {})`; `process.on('exit', () => console.log('sent:' + count))`; nothing else (no `flush`). Expect `stdout` to be `sent:1\n`, `stderr` empty, `exitCode` 0, elapsed below `MAX_EXIT_MS`.
2. `the exit flush gives up within five seconds when the backend does not answer` — the sink's `fetch` returns a promise that never settles (`() => new Promise<Response>(() => {})`), still `unref()`'d; transport options `{ flushIntervalMs: 60_000, timeout: 60_000, onDropped: d => console.log('dropped:' + d.count + ':' + d.reason), onError: () => {} }`; one `log`. Expect `stdout` to contain `dropped:1:closed`, `exitCode` 0, elapsed at least 4500 ms and below 15000 ms (observed 5.7 s; `_helpers/child-process.ts` notes a busy machine can take seconds just to start a process). Give the test a 30 s timeout (`CHILD_PROCESS_TIMEOUT_MS` from `../_helpers/child-process`).
3. `a script that flushed exits without waiting` — as test 1 but the script ends with `await transport.flush()` and prints `sent:` right after it; also register a `process.on('exit')` that prints `exit`. Expect `stdout` `sent:1\nexit\n` (no second request), elapsed below `MAX_EXIT_MS`.

If the option names differ from what `BatchTransportOptions` declares (read it in `src/adapters/shared.ts` before writing), use the declared ones.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts` → tests 1 and 2 fail (test 1 prints `sent:0`, test 2 exits at once with no `dropped` line); test 3 passes; every other test passes.

### Step 2: Close waiting queues from one `beforeExit` listener

In `src/adapters/shared.ts`, above `createBatchQueue`:

```ts
const EXIT_CLOSE_TIMEOUT_MS = 5000

/**
 * Queues whose entries wait on their unref'd interval timer. A process whose
 * event loop empties would otherwise exit before that timer fires.
 */
const waitingOnTimer = new Set<() => Promise<void>>()
let exitListenerAdded = false

const closeWaitingQueues = async (): Promise<void> => {
  await Promise.allSettled(Array.from(waitingOnTimer, close => close()))
}

const closeBeforeExit = (close: () => Promise<void>): void => {
  waitingOnTimer.add(close)
  if (
    exitListenerAdded ||
    typeof process === 'undefined' ||
    typeof process.once !== 'function'
  ) {
    return
  }
  exitListenerAdded = true
  // `beforeExit`, not a signal: signals belong to the application.
  process.once('beforeExit', closeWaitingQueues)
}
```

The listener is added once per process and never re-added: after it ran, the loop empties again and the process exits. Re-adding it would let a queue that is still failing keep the process alive one deadline at a time.

Inside `createBatchQueue`:

1. Right after `close` is defined, add:

   ```ts
   const closeOnExit = async (): Promise<void> => {
     try {
       await close({ signal: AbortSignal.timeout(EXIT_CLOSE_TIMEOUT_MS) })
     } catch (error) {
       report(error)
     }
   }
   ```

2. In `armTimer`, after `timer.unref?.()`, add `closeBeforeExit(closeOnExit)`.
3. In `drain`, after the `if (timer) { ... }` block, add `waitingOnTimer.delete(closeOnExit)`, so a queue that sent its entries is not held in the set (and not kept alive in memory by it).

**Verify**: `bun run typecheck` → exit 0. `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts` → 0 fail. `cd packages/logixlysia && bun test __tests__/adapters __tests__/plugin/shutdown-deadline.test.ts __tests__/plugin/shutdown.test.ts` → 0 fail.

### Step 3: Check Node by hand

Build, then run this file with Node from the repository root (write it outside the repository, for example `/tmp/exit-flush.mjs`; do not commit it):

```js
import http from 'node:http'
const dist = process.argv[2]
const { createBetterStackTransport } = await import(`${dist}/better-stack.js`)
let hits = 0
const server = http.createServer((req, res) => { hits++; req.resume(); req.on('end', () => res.end('ok')) })
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
server.unref()
const transport = createBetterStackTransport({ sourceToken: 'x', endpoint: `http://127.0.0.1:${server.address().port}` })
transport.log('INFO', 'hello', {})
process.on('exit', () => console.log(`node hits at exit: ${hits}`))
```

**Verify**: `cd packages/logixlysia && bun run build && cd ../.. && node /tmp/exit-flush.mjs "$PWD/packages/logixlysia/dist"` → prints `node hits at exit: 1`. (On `1f3f0d3` it printed `0`.) If it prints `0`, STOP.

Commit: `feat(adapters): send buffered entries before a script exits` (source and tests). Body: why scripts lost their last batch, why `beforeExit` and not a signal, why `close` with a 5 s deadline, and that `process.exit()` and signals are still not covered.

### Step 4: Docs and changeset

- `apps/docs/content/features/background-jobs.mdx`, section `## Scripts` (line 98): replace the first paragraph with: "When a script's work is done and nothing else keeps it running, the adapters send what they still buffer before the process exits, waiting at most five seconds for a backend that does not answer. That runs only when the process ends on its own. A script that calls `process.exit()`, or stops on a signal, skips it, so end the script with `flushLogixlysia`, passing the same `options` object you gave the plugin:" Keep the example and the two paragraphs after it.
- `apps/docs/content/adapters/overview.mdx`, the "What that does not cover" list (line 152): change "A process that exits without calling `app.stop()`, including a bare `SIGINT` with no handler." to "A process that exits through `process.exit()` or a signal without calling `app.stop()`, including a bare `SIGINT` with no handler. A process that ends on its own because nothing is left to do is covered: each adapter sends what it still buffers first, waiting at most five seconds, and reports what it gave up through `onDropped` as `closed`."
- Create `.changeset/flush-batches-before-exit.md`:

  ```md
  ---
  'logixlysia': minor
  ---

  A script, cron job or worker that ends on its own no longer loses the entries its adapters still buffer. Before the process exits, each adapter sends them, waiting at most five seconds for a backend that does not answer and reporting what it gave up through `onDropped` as `closed`. A process that ends through `process.exit()` or a signal still needs `flushLogixlysia`. No signal handler is installed.
  ```

**Verify**: `bun run lint` → exit 0. `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main -- . | grep -i "$NAME"` → prints nothing.

Commit: `docs(adapters): say that buffered entries are sent when a process ends`. If `bun run lint` asks for the changeset in the first commit, move it there instead.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Three child-process tests in `__tests__/adapters/shared.test.ts`, modelled on the two at 1019-1078: delivery at exit, the 5 s bound with `onDropped`, and no extra request after an explicit flush. They run under the CI's Bun 1.3.14, which is the check that Bun 1.3 runs async `beforeExit` work.
- Step 3 checks Node by hand against the build.
- The existing test "a process whose only pending work is a retry backoff exits promptly" must keep passing: it uses `postWithRetry` without a queue.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "process.once('beforeExit'" packages/logixlysia/src/adapters/shared.ts` prints one line
- [ ] `grep -rn "process.on('SIG\|process.once('SIG" packages/logixlysia/src` prints nothing
- [ ] `cd packages/logixlysia && bun test __tests__/adapters` reports 0 fail, including the three new tests
- [ ] Step 3 printed `node hits at exit: 1`
- [ ] `.changeset/flush-batches-before-exit.md` exists with `'logixlysia': minor`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- Test 1 still prints `sent:0` after Step 2 under the Bun you run: async `beforeExit` work may not run on that version. Report the Bun version.
- Test 2 takes longer than 15 s, or a test hangs: the deadline did not abort the request in flight.
- An existing test in `__tests__/adapters`, `__tests__/plugin` or `__tests__/logger` starts to hang or takes seconds longer than before: the listener is holding a process open somewhere it should not.
- The change seems to need a signal handler, `process.on('exit')`, or a change to `flushLogixlysia`.

## Maintenance notes

- `waitingOnTimer` holds a queue only while entries wait on its timer; `drain` removes it. A new code path that buffers entries without `armTimer` must call `closeBeforeExit` too, or its entries are lost at exit again.
- The exit path **closes** the queue. If something logs after `beforeExit` ran (another listener, say), those entries are dropped and reported as `closed`, as after any close.
- A runtime without `process` (an edge worker) gets no listener; such runtimes have `waitUntil` for this, documented under `config.waitUntil`.
- A reviewer should check that no signal handler was added and that the 5 s deadline bounds the exit.
