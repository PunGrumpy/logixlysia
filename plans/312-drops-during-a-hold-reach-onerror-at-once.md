# Plan 312: Entries dropped while nothing is in flight reach `onError` when they are dropped

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters/shared.test.ts apps/docs/content/adapters/overview.mdx` Plans 310 and 311 change `Batch`, `takeBatch`, `endBatch`, `runSend` and `drainUntil` in `shared.ts`; once they have merged, those differences are expected. Compare the excerpts of `reportDropped`, the `finally` of `runSend` and `push` below against the live code; a mismatch there is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none in code. It edits the same file as plans 310 and 311: branch from `main` after 311 merges.
- **Category**: bug
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

When an adapter's queue is full, a new entry is dropped. `onDropped` hears of it at once, and the adapter's `onError` (or stderr, without one) gets a summary, "N entries dropped while M were already waiting". That summary is sent only from the end of a send. While a `Retry-After` hold lasts, or after the exit budget is spent, no send is in flight, so the summary waits for the next send to end: up to an hour (`MAX_RETRY_HOLD_MS`).

Measured at `612274d5` with a `429` and `Retry-After: 4`, `maxBatchSize: 1`, `maxPendingBatches: 1`: `onDropped(queue-full)` fired at 4 ms, and `onError` got "2 entries dropped" at 4004 ms. An app that alerts on transport errors through `onError`, as the docs suggest by forwarding it to `config.onError`, sees silence for the whole quota window, which is exactly when it is losing entries.

After this plan, a drop that happens while no send is in flight is reported to `onError` at once. Later drops in the same stretch are summed and reported at most once every five seconds, the interval the stderr path already uses, so an hour of dropped entries is not an hour of `onError` calls.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/adapters/shared.ts`: `createBatchQueue` (line 894).
- `__tests__/adapters/shared.test.ts`: `describe('a Retry-After answer', ...)` at line 2792; the helpers `transportWith` (line 2767), `quiet` (2780) and `logMany` (2783); `setSystemTime` is already imported from `bun:test` (line 1) and used at line 2470.
- `apps/docs/content/adapters/overview.mdx:92`: describes the waiting bound and drops.

The interval, `src/adapters/shared.ts:20`:

```ts
const REPORT_INTERVAL_MS = 5000
```

The reporter, `src/adapters/shared.ts:704-728`. With an `onError` it always calls it and returns `true`; without one it writes to stderr at most once per `REPORT_INTERVAL_MS` and returns `false` when it held a report back:

```ts
const createQueueReporter = (
  name: string,
  onError?: (error: unknown) => void
): ((error: unknown) => boolean) => {
  let lastReportedAt = 0

  return error => {
    if (onError) {
      try {
        onError(error)
      } catch {
        // Swallow errors thrown by the hook itself.
      }
      return true
    }

    const now = Date.now()
    if (now - lastReportedAt < REPORT_INTERVAL_MS) {
      return false
    }
    lastReportedAt = now
    console.error(`[logixlysia] ${name} transport failed:`, error)
    return true
  }
}
```

`reportDropped`, `src/adapters/shared.ts:964-978`; a count held back is kept for the next report:

```ts
const reportDropped = (): void => {
  if (dropped === 0) {
    return
  }
  const count = dropped
  dropped = 0
  const reported = reportDrops(
    new Error(
      `[logixlysia] ${input.name} transport: ${count} entries dropped while ${maxWaiting} were already waiting`
    )
  )
  if (!reported) {
    dropped += count
  }
}
```

Its only caller is the end of `runSend`, `src/adapters/shared.ts:1099-1112`:

```ts
    } finally {
      inFlight.delete(batch)
      while (
        buffer.length >= input.maxBatchSize &&
        inFlight.size < maxConcurrent &&
        !holdsOwnSends()
      ) {
        startSend(true)
      }
      if (buffer.length === 0 && inFlight.size === 0) {
        heldQueues.delete(held)
      }
      reportDropped()
    }
```

`push`, `src/adapters/shared.ts:1384-1411`, where a drop happens. The bound applies while a send is in flight or while the queue holds its own sends (a hold, or a spent exit budget):

```ts
  const push = (entry: LogEntry): Promise<void> | undefined => {
    if (closed) {
      notifyDropped(input.onDropped, 1, 'closed')
      return
    }
    if (processExited) {
      loggedAfterExit += 1
      lateQueues.add(held)
      return
    }
    if ((inFlight.size > 0 || holdsOwnSends()) && buffer.length >= maxWaiting) {
      dropped += 1
      notifyDropped(input.onDropped, 1, 'queue-full')
      if (!evictQuieter(entry.level)) {
        return
      }
    }
    buffer.push(entry)
    ...
```

While a send is in flight, its `finally` reports the drops when it ends, so that case needs no change. The case to fix is a drop with `inFlight.size === 0`.

Judgment call, made by the planner: reporting from `push` on every drop would call `onError` once per dropped entry for as long as a hold lasts. The plan reports the first drop at once and then at most once per `REPORT_INTERVAL_MS`, keeping the count in `dropped` in between, so `reportDropped` sums it. The count left at the end of a stretch is reported by the next send's `finally`, as today.

Repo conventions that apply here:

- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`. Do not name it anywhere in this change.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| New tests | `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "reaches onError"` | all pass |
| Adapter tests | `cd packages/logixlysia && bun test __tests__/adapters` | 0 fail |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 (lint, changeset check, typecheck, build, tests) |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/adapters/shared.ts` (`createBatchQueue`: one new variable and the drop branch of `push`)
- `packages/logixlysia/__tests__/adapters/shared.test.ts` (`describe('a Retry-After answer', ...)` only)
- `apps/docs/content/adapters/overview.mdx` (line 92)
- `.changeset/drops-during-a-hold-reported-at-once.md` (create)

**Out of scope** (do NOT touch):

- `createQueueReporter`, `reportDropped`'s message text (its "1 entries" grammar included), `REPORT_INTERVAL_MS`.
- `runSend`'s `finally`: drops during a send are still reported when it ends.
- The `withRedaction` wrapper (`src/desertant.ts`), which has its own queue.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p20b-312-report-drops-during-hold` from `origin/main`, after plan 311 has merged.
- Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `fix(adapters): stay away from a backend for as long as its Retry-After asks`.
- No attribution of any kind: no `Co-Authored-By`, no "Generated with" line, no mention of AI, agents, assistants, plans or plan numbers, in commits or in pull request text.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- One commit is fine: `fix(adapters): report entries dropped during a Retry-After wait when they are dropped`.
- Do not push and do not open a pull request unless the reviewer who dispatched you says so.

## Steps

### Step 1: Write the failing tests

Add to `describe('a Retry-After answer', ...)` in `__tests__/adapters/shared.test.ts`, next to `'entries beyond the waiting bound are dropped during a hold'` (line 2873), which is the pattern:

1. `'a drop during a hold reaches onError when it happens'`:

   ```ts
   const stub = stubFetch([ONE_HOUR])
   const onError = mock((_error: unknown) => {})
   const onDropped = mock((_info: { count: number; reason: string }) => {})
   try {
     const transport = transportWith({
       flushIntervalMs: 10,
       maxBatchSize: 1,
       maxPendingBatches: 1,
       onDropped,
       onError
     })
     logMany(transport, 1)
     await waitFor(() => onDropped.mock.calls.length === 1)
     onError.mockClear()

     logMany(transport, 2)
     await sleep(10)

     expect(onDropped.mock.calls.slice(1)).toEqual([
       [{ count: 1, reason: 'queue-full' }]
     ])
     expect(
       onError.mock.calls.map(([error]) => (error as Error).message)
     ).toEqual([
       '[logixlysia] Test transport: 1 entries dropped while 1 were already waiting'
     ])
     await transport.close().catch(quiet)
   } finally {
     stub.restore()
   }
   ```

   With `maxWaiting` 1, the first of the two entries waits and the second is dropped. `onError.mockClear()` removes the `HTTP 429` report of the first batch. Read the transport's `name` from `transportWith` (it is `'Test'`) and adjust the expected text only if it differs.

2. `'drops during a hold reach onError at most once every five seconds'`: same setup. After `onError.mockClear()`, `logMany(transport, 3)` (one waits, two dropped), `await sleep(10)`, expect exactly one `onError` call, with `1 entries dropped`. Then `setSystemTime(new Date(Date.now() + 6000))`, `logMany(transport, 1)` (one more drop), `await sleep(10)`, and expect a second `onError` call whose message contains `2 entries dropped` (the held-back drop plus the new one). Call `setSystemTime()` in a `finally` so the clock is restored even when an assertion fails. The hold is one hour, so moving the clock six seconds keeps it on hold.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "reaches onError|reach onError"` → both fail (`onError` was not called). If either passes, STOP.

### Step 2: Report drops from `push` when nothing is in flight

In `src/adapters/shared.ts`, `createBatchQueue`:

1. Next to `let dropped = 0` (line 912), add:

   ```ts
   /** When `push` last reported drops itself, with no send in flight to do it. */
   let dropsReportedAt = 0
   ```

2. In `push`, right after `notifyDropped(input.onDropped, 1, 'queue-full')` and before the `evictQuieter` check, add:

   ```ts
   // With nothing in flight no send ends to report this, during a
   // `Retry-After` wait or once the exit budget is spent.
   if (
     inFlight.size === 0 &&
     Date.now() - dropsReportedAt >= REPORT_INTERVAL_MS
   ) {
     dropsReportedAt = Date.now()
     reportDropped()
   }
   ```

Do not change `reportDropped` or `runSend`.

**Verify**: `bun run typecheck` → exit 0. `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "reaches onError|reach onError"` → both pass. `cd packages/logixlysia && bun test __tests__/adapters` → 0 fail. In particular `'carries a drop count the stderr rate limit holds back into the next report'` (line 2441) and the child-process test `'entries beyond the waiting bound are dropped once the exit budget is spent'` (line 1524) must still pass.

### Step 3: Prove the tests fail on `main`'s source

Commit first so `HEAD` holds your change.

```sh
git show origin/main:packages/logixlysia/src/adapters/shared.ts > packages/logixlysia/src/adapters/shared.ts
cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "reaches onError|reach onError"; cd ../..
git checkout HEAD -- packages/logixlysia/src/adapters/shared.ts
```

**Verify**: the middle command reports 2 fail; afterwards `git status --short packages/logixlysia/src` prints nothing.

### Step 4: Docs and changeset

`apps/docs/content/adapters/overview.mdx:92`: after the sentence that ends "so an `ERROR` is not lost to a burst of `DEBUG` lines.", add: "Dropped entries are also counted to the adapter's `onError`: when a request ends, or, while none is in flight (during a `Retry-After` wait, say), when they are dropped, at most once every five seconds."

Create `.changeset/drops-during-a-hold-reported-at-once.md`:

```md
---
'logixlysia': patch
---

Entries an HTTP adapter drops because its queue is full, while no request is in flight, now reach its `onError` when they are dropped, at most once every five seconds. During a `Retry-After` wait the report used to come only after the wait ended, up to an hour later.
```

**Verify**: `bun run format && bun run lint` → exit 0.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Two tests in `describe('a Retry-After answer', ...)`: the first drop is reported at once, and later drops are summed into one report per five seconds. Both fail on `main` and pass after.
- Existing drop-report tests (line 2441, and `describe('onDropped', ...)` at 3123) pass unchanged.

## Done criteria

- [ ] `grep -n "dropsReportedAt" packages/logixlysia/src/adapters/shared.ts` prints three or four lines
- [ ] `cd packages/logixlysia && bun test __tests__/adapters` reports 0 fail
- [ ] Step 3 showed both new tests failing on `main`'s `shared.ts`
- [ ] `.changeset/drops-during-a-hold-reported-at-once.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

Stop and report back (do not improvise) if:

- The excerpts of `reportDropped`, `runSend`'s `finally` or `push` do not match the live code.
- A new test passes before Step 2.
- An existing test that checks `onError` calls or stderr output changes its expected order or count after Step 2. Report the test and both outputs.
- The fix seems to need a change to `createQueueReporter` or the report's message.
- A step's verification fails twice after a reasonable fix attempt.

## Maintenance notes

- Drops are now reported from two places: the end of a send, and `push` when nothing is in flight. Both go through `reportDropped`, which sums held-back counts, so a drop is counted once.
- The `push` path is throttled by `dropsReportedAt`; the send path is not, because sends already space the reports out.
- A reviewer should check that the throttle uses `REPORT_INTERVAL_MS` and that nothing in `push` reports when a send is in flight.
