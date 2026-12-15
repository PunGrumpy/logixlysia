# Plan 311: No send starts after an exit round has run out of time

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters/shared.test.ts apps/docs/content/adapters/overview.mdx apps/docs/content/features/background-jobs.mdx` Plan 310 changes `Batch`, `takeBatch`, `endBatch` and `runSend` in `shared.ts`; once it has merged, those differences are expected. Compare the excerpts of `exitBudget`, `holdsOwnSends`, `drainUntil`, `armTimer` and `push` below against the live code; a mismatch there is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none in code. It edits the same file as plan 310: branch from `main` after 310 merges.
- **Category**: bug
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

When a process's event loop empties, the HTTP adapters send what they hold in "rounds" before it exits. The docs promise at most five seconds per round, and that "a round whose backend does not answer in time ends this send for good" (`apps/docs/content/adapters/overview.mdx:158`). At the round's deadline the adapter aborts its requests in flight. But a drain that the interval timer or a `log()` started, and that was waiting for a free request slot, wakes up when the abort frees the slot and starts a new request. That request runs for the adapter's full request `timeout` against the backend the round just found unresponsive, and holds the process open all that time.

Measured at `612274d5` against a backend that never answers, with `retries: 0` and `timeout: 8000`:

- A `beforeExit` listener that logs one line (interval timer at 100 ms): request 2 started at 5008 ms, right after the round gave up request 1, and the process exited at 13 s.
- A `beforeExit` listener that logs three lines with `maxBatchSize: 3`, `maxEntriesPerRequest: 1`, `maxConcurrentRequests: 2` (a `log()` that fills a batch): requests 3 and 4 started at 5014 ms and 5026 ms, and the process exited at 13 s.

With `timeout: 30000` the process would wait about 35 s. After this plan, a drain that neither `flush()` nor `close()` started stops once the exit budget is spent, both when it starts and each time it wakes from a wait. What it leaves buffered is sent on the interval timer if the process keeps running, or reported through `onDropped` as `send-failed` when it exits, as the docs already say for the rest.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/adapters/shared.ts`: the exit send (`exitBudget` at line 782, `sendHeldEntries` at 812) and `createBatchQueue` (line 894).
- `__tests__/adapters/shared.test.ts`: `describe('a process that ends on its own', ...)` at line 1165, child-process tests built with `exitScript` (line 1141).
- `apps/docs/content/adapters/overview.mdx:158` and `apps/docs/content/features/background-jobs.mdx:101` describe the bound.

The exit budget, `src/adapters/shared.ts:777-788`. Its comment states the intent this plan enforces:

```ts
/**
 * The send before exit, shared by every queue. Once `spent`, a queue starts
 * no send on its own except on its interval timer, so nothing it starts can
 * hold a process that is exiting. Once `over`, no round starts again.
 */
const exitBudget = {
  closesAt: 0,
  deadlineAt: 0,
  over: false,
  sends: 0,
  spent: false
}
```

The deadline, `src/adapters/shared.ts:838-845`, sets `spent` and then aborts:

```ts
const timer = setTimeout(() => {
  // Before the abort, so a hook that logs while requests are given up
  // starts no send that outlives the budget. A backend that did not answer
  // in time is not tried again before exit.
  exitBudget.spent = true
  exitBudget.over = true
  deadline.abort()
}, left)
```

`resetIfStillRunning` (`:800-810`) clears `spent` 1 ms later from an unref'd timer, which fires only if something else keeps the process running. So `spent` is true only while the process may be exiting.

The queue's checks, `src/adapters/shared.ts:919-923`:

```ts
let heldUntil = 0
const onHold = (): boolean => Date.now() < heldUntil
/** Whether the queue starts no send on its own except on its timer. */
const holdsOwnSends = (): boolean => onHold() || exitBudget.spent
```

`DrainCaller`, `src/adapters/shared.ts:666-676`:

```ts
/** A `flush()`, `close()`, `log()` or timer waiting on a drain. */
interface DrainCaller {
  /** The first failure of a send the drain started. */
  failure?: unknown
  /**
   * A `flush()` or `close()` sends through a `Retry-After` hold; a drain the
   * interval timer or a `log()` started stops at it.
   */
  explicit: boolean
  waiting: boolean
}
```

`drainUntil`, `src/adapters/shared.ts:1151-1176`. The check at the top runs on entry and again on every recursion, that is after every wait, but it looks only at `onHold()`:

```ts
const drainUntil = async (
  target: number,
  signal: AbortSignal | undefined,
  caller: DrainCaller
): Promise<void> => {
  if (reached(target)) {
    return
  }
  if (!caller.explicit && onHold()) {
    // The drain cleared the interval timer, and a push during the wait may
    // have armed it again; either way it next fires when the hold ends.
    clearTimeout(timer)
    armTimer(Math.min(heldUntil - Date.now(), MAX_TIMER_DELAY_MS))
    return
  }
  while (canSendBefore(target)) {
    keepFailure(startSend(false), caller)
  }
  const finished = await settlesBefore(Promise.race(inFlight.values()), signal)
  if (finished && !signal?.aborted) {
    return drainUntil(target, signal, caller)
  }
}
```

The timer and `armTimer`, `src/adapters/shared.ts:1201-1212`:

```ts
const flushFromTimer = async (): Promise<void> => {
  try {
    await drain(false)
  } catch (error) {
    report(error)
  }
}

const armTimer = (delayMs = input.flushIntervalMs): void => {
  timer = setTimeout(flushFromTimer, delayMs)
  timer.unref?.()
}
```

`push`, `src/adapters/shared.ts:1406-1410`, already checks `holdsOwnSends()` before it starts a drain, but a drain it started earlier in the round can wait past the deadline:

```ts
if (buffer.length >= input.maxBatchSize) {
  return inFlight.size < maxConcurrent && !holdsOwnSends()
    ? drain(false)
    : undefined
}
```

`flush()` and `close()` call `drain(true, ...)`; the exit round itself calls `drain(true, signal)` through `sendOrGiveUp` (`:1266-1291`). Those are explicit and must not change.

Note on the re-arm delay: when the drain stops because of `exitBudget.spent` and there is no hold, `heldUntil - Date.now()` is zero or negative. Re-arming with that would fire the timer at once, again and again, while `spent` lasts. Use the interval in that case.

**Tests to model after**: `__tests__/adapters/shared.test.ts:1141-1163` (`exitScript`) and the test at `:1300-1325`, `'with a backend that does not answer, a listener that logs every time waits five seconds in all'`. They run `spawnSync(['bun', '-e', script], { cwd: packageRoot, timeout: CHILD_PROCESS_TIMEOUT_MS })` and assert on `stdout`, `exitCode` and elapsed time. `bun test` does not emit `beforeExit`, so these tests need a child process.

Repo conventions that apply here:

- CI pins Bun 1.3.14 (root `package.json` `packageManager`); the Elysia `rc` leg runs Bun 1.4.5.
- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`. Do not name it anywhere in this change.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Exit tests | `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "ends on its own"` | all pass (takes about a minute) |
| Adapter and shutdown suites | `cd packages/logixlysia && bun test __tests__/adapters __tests__/plugin/shutdown-deadline.test.ts __tests__/plugin/shutdown.test.ts` | 0 fail |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 (lint, changeset check, typecheck, build, tests) |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/adapters/shared.ts` (`drainUntil`, and the doc comments of `exitBudget`, `holdsOwnSends` and `DrainCaller.explicit`)
- `packages/logixlysia/__tests__/adapters/shared.test.ts` (`describe('a process that ends on its own', ...)` only)
- `apps/docs/content/adapters/overview.mdx` (line 158)
- `apps/docs/content/features/background-jobs.mdx` (line 101)
- `.changeset/no-send-after-exit-round.md` (create)

**Out of scope** (do NOT touch):

- `sendHeldEntries`, `resetIfStillRunning`, the constants `EXIT_SEND_TIMEOUT_MS`, `MAX_EXIT_SENDS`, `EXIT_SEND_WINDOW_MS`.
- `flush()`, `close()`, `sendOrGiveUp`, `sendOnExit`: explicit drains keep sending.
- The hold rules (`heldUntil`, `endBatch`) and `push`'s drop handling: plans 310 and 312.
- Signal handlers and `process.on('exit')` logic.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p20b-311-no-send-after-exit-round` from `origin/main`, after plan 310 has merged.
- Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `feat(adapters): send buffered entries before a script exits`.
- No attribution of any kind: no `Co-Authored-By`, no "Generated with" line, no mention of AI, agents, assistants, plans or plan numbers, in commits or in pull request text.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- One commit is fine: `fix(adapters): start no send after an exit round runs out of time`.
- Do not push and do not open a pull request unless the reviewer who dispatched you says so.

## Steps

### Step 1: Write the failing tests

Add two tests to `describe('a process that ends on its own', ...)` in `__tests__/adapters/shared.test.ts`, in the style of `'with a backend that does not answer, a listener that logs every time waits five seconds in all'` (line 1300). Both use `exitScript`, a backend that never answers and counts requests, and the `CHILD_PROCESS_TIMEOUT_MS` budget for the test and for `spawnSync`'s `timeout`.

1. `'a timer drain waiting when an exit round runs out starts no request after it'`:

   ```ts
   const script = exitScript({
     end: `let ran = false
     process.on('beforeExit', () => {
       if (ran) return
       ran = true
       transport.log('INFO', 'done', {})
     })
     process.on('exit', () => console.log('requests:' + count))`,
     fetch: '() => { count += 1; return new Promise(() => {}) }',
     flushIntervalMs: 100,
     options: `retries: 0,
     timeout: 8000,
     onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
     onError: () => {}`
   })
   ```

   Expect `stdout` to contain `requests:1\n` and not `requests:2`, `exitCode` 0, elapsed at least 4500 ms and below 12 000 ms.

2. `'a log that filled a batch during an exit round starts no request after it'`: same `fetch`, `flushIntervalMs` left at the `exitScript` default (60 000), and

   ```ts
     end: `let ran = false
     process.on('beforeExit', () => {
       if (ran) return
       ran = true
       for (const message of ['a', 'b', 'c']) {
         transport.log('INFO', message, {})?.catch(() => {})
       }
     })
     process.on('exit', () => console.log('requests:' + count))`,
     options: `maxBatchSize: 3,
     maxEntriesPerRequest: 1,
     maxConcurrentRequests: 2,
     retries: 0,
     timeout: 8000,
     onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
     onError: () => {}`
   ```

   Expect `stdout` to contain `requests:2\n` and not `requests:3` or `requests:4`, `exitCode` 0, elapsed at least 4500 ms and below 12 000 ms. (Request 1 is the round's `hello`, request 2 is `a`, started by the `log()` before the deadline. That one is allowed; it is aborted at the deadline.)

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "starts no request after it"` → both fail. Observed on `main`'s source with the same scripts: test 1 printed `requests:2` and took 13 s; test 2 printed `requests:4` and took 13 s. If either passes, STOP.

### Step 2: Stop non-explicit drains once the queue holds its own sends

In `src/adapters/shared.ts`, `drainUntil`, replace the hold branch with:

```ts
if (!caller.explicit && holdsOwnSends()) {
  // The drain cleared the interval timer, and a push during the wait may
  // have armed it again. During a hold it next fires when the hold ends;
  // once the exit budget is spent, after the usual interval, which fires
  // only if the process keeps running.
  clearTimeout(timer)
  armTimer(
    onHold()
      ? Math.min(heldUntil - Date.now(), MAX_TIMER_DELAY_MS)
      : input.flushIntervalMs
  )
  return
}
```

Nothing else in `drainUntil` changes. The check runs on entry and after each wait, because the function recurses after every wait.

Then bring three comments in line with the rule:

- `exitBudget` (line 777): replace "Once `spent`, a queue starts no send on its own except on its interval timer, so nothing it starts can hold a process that is exiting." with "Once `spent`, a queue starts no send on its own, and a drain the timer or a `log()` started stops, so nothing it starts can hold a process that is exiting. The budget starts over if the process keeps running."
- `holdsOwnSends` (line 922): replace its doc comment with `/** Whether the queue starts no send on its own: a hold, or a spent exit budget. */`.
- `DrainCaller.explicit` (line 671): replace with "A `flush()` or `close()` sends through a `Retry-After` hold and a spent exit budget; a drain the interval timer or a `log()` started stops at either."

**Verify**: `bun run typecheck` → exit 0. `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "starts no request after it"` → both pass. Then `cd packages/logixlysia && bun test __tests__/adapters __tests__/plugin/shutdown-deadline.test.ts __tests__/plugin/shutdown.test.ts` → 0 fail. In particular `'what a deadline round left buffered goes out on the timer while the process keeps running'` (line 1391) and `'a process that keeps running after a beforeExit sends what it logs later'` (line 1428) must pass: they prove a process that keeps running still sends on the timer.

### Step 2b: The refill after a request the deadline gave up starts nothing

Reported by a sibling audit after this plan was written (not yet reproduced by the advisor). `exitBudget` sets `spent` and `over` before it aborts the round's requests, then its `finally` calls `resetIfStillRunning()`, whose unref'd 1 ms timer clears `spent` again even though `over` is true. If an aborted `fetch` rejects after that millisecond, the refill loop in `runSend`'s `finally` reads `holdsOwnSends()` as false and starts a new request, which holds the process for the adapter's full `timeout`. Observed: with the abort rejection delayed 5–20 ms and at least `maxBatchSize` entries buffered during the give-up, `timeout: 12000` started a new fetch at about 5.01 s and the process lived 17 s; `timeout: 60000` lived 65 s. It was seen once without a stub under `bun test --randomize --seed 7`.

1. Write a test first in the same `describe` as Step 1: a stubbed `fetch` that never answers but rejects 20 ms after its signal aborts, `timeout: 12000`, `maxBatchSize` entries logged from a `beforeExit` listener while the round is giving up. Assert the child process makes exactly one request and exits well under the `timeout` (assert on the request count and an upper bound of a few seconds, not on exact timing). Confirm it fails on `main`'s source.
2. Fix: a send whose signal was aborted by the exit deadline ends without refilling. The refill loop in `runSend`'s `finally` must also stop when `exitBudget.over` is true and the process has not shown it is still running, or when the batch's own exit `signal` is aborted. Pick the smaller of the two and say which in the commit body. Do not change `resetIfStillRunning`'s timing.
3. Commit it separately: `fix(adapters): start no send after a request the exit deadline gave up`.

If the test cannot be made to fail on `main`'s source within an hour, STOP and report what you observed instead.

### Step 3: Prove the tests fail on `main`'s source

```sh
git show origin/main:packages/logixlysia/src/adapters/shared.ts > packages/logixlysia/src/adapters/shared.ts
cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "starts no request after it"; cd ../..
git checkout HEAD -- packages/logixlysia/src/adapters/shared.ts
```

Commit first so `HEAD` holds your change. **Verify**: the middle command reports 2 fail; afterwards `git status --short packages/logixlysia/src` prints nothing.

### Step 4: Docs and changeset

- `apps/docs/content/adapters/overview.mdx:158`: replace the sentence "These bounds cover the sends the rounds start; a send that the interval timer or a full batch starts meanwhile is bounded by the adapter's request `timeout`." with "Once a round has run out of time, neither the interval timer nor a batch that fills starts a request until the process shows it is still running, so no request outlives that round."
- `apps/docs/content/features/background-jobs.mdx:101`: replace "It waits at most ten seconds for the sends it starts, plus up to the adapter's request `timeout` for a send its interval timer started meanwhile, and gives up for good on a backend that does not answer within five seconds." with "It waits at most ten seconds in all, and gives up for good on a backend that does not answer within five seconds."
- Create `.changeset/no-send-after-exit-round.md`:

  ```md
  ---
  'logixlysia': patch
  ---

  When a process that ends on its own gives up on a backend that did not answer within the five seconds before exit, the adapters no longer start another request to it right after. A send the interval timer or a full batch had been waiting to start used to begin then and hold the process for the adapter's whole request `timeout`. What is left is reported through `onDropped` as `send-failed` when the process exits, or sent as usual if it keeps running.
  ```

**Verify**: `bun run format && bun run lint` → exit 0. `grep -n "meanwhile" apps/docs/content/adapters/overview.mdx apps/docs/content/features/background-jobs.mdx` prints nothing.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Two child-process tests in `describe('a process that ends on its own', ...)`: the timer path and the `log()` path. Both fail on `main` (`requests:2` and `requests:4`, 13 s each) and pass after.
- Existing exit tests, especially lines 1391 and 1428, prove a process that keeps running still sends on the timer.
- Existing hold tests (`describe('a Retry-After answer', ...)`) prove the hold branch still re-arms for the hold's end.

## Done criteria

- [ ] `grep -n "caller.explicit && holdsOwnSends()" packages/logixlysia/src/adapters/shared.ts` prints one line
- [ ] `grep -n "caller.explicit && onHold()" packages/logixlysia/src/adapters/shared.ts` prints nothing
- [ ] `cd packages/logixlysia && bun test __tests__/adapters __tests__/plugin` reports 0 fail
- [ ] Step 3 showed both new tests failing on `main`'s `shared.ts`
- [ ] `.changeset/no-send-after-exit-round.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

Stop and report back (do not improvise) if:

- The excerpts of `exitBudget`, `holdsOwnSends`, `drainUntil`, `armTimer` or `push` do not match the live code.
- A new test passes before Step 2.
- After Step 2, test 2 prints `requests:1` (the `log()` before the deadline did not send) or an existing exit test changes its `stdout`. Report the test and both outputs.
- A test hangs or takes longer than 15 s: something still holds the process.
- The fix seems to need a change to `flush()`, `close()`, `sendHeldEntries` or a public type.
- A step's verification fails twice after a reasonable fix attempt.

## Maintenance notes

- Every send the queue starts on its own now checks `holdsOwnSends()`: the `push` size trigger, the chained send in `runSend`'s `finally`, and every pass of a non-explicit `drainUntil`. A new automatic send path must check it too.
- While `spent` lasts and nothing else holds the process, the re-armed timer is unref'd and never fires, so it adds no wait. If the process keeps running, `resetIfStillRunning` clears `spent` within a millisecond and the timer sends at its next interval.
- A reviewer should check that explicit drains (`flush()`, `close()`, the exit round) are untouched, and that the re-arm uses the interval, not a negative delay, when there is no hold.
