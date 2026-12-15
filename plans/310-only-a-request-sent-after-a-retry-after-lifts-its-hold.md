# Plan 310: Only a request sent after a `Retry-After` lifts the hold it set

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters/shared.test.ts apps/docs/content/adapters/overview.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none. Plans 311 and 312 edit the same file and branch from `main` after this one merges.
- **Category**: bug
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

When a backend answers `429` with `Retry-After`, the HTTP adapters hold their queue: no send starts on the timer or from a `log()` until that time, and "a delivered batch ends the wait". With `maxConcurrentRequests` above 1, another request can already be on the wire when the `429` arrives. When that older request then succeeds, it lifts the hold, although the backend never answered a request sent after its rate limit.

Measured at `612274d5` with `maxConcurrentRequests: 2`, `maxBatchSize: 1`: request 1 was sent at 5 ms and answered 200 at about 305 ms; request 2 got `429` with `Retry-After: 60` at once. Entries logged after the `429` went out as request 3 at 306 ms, about 200 ms into a 60-second window. The queue went back to full speed during the backend's quota window, which is the request stream the hold exists to stop, and which can extend a vendor's rate-limit ban.

After this plan, a delivery lifts the hold only when the attempt that delivered it started after the hold began. A request that was already on the wire carries on and ends as before, but it no longer cancels the wait. A retry that starts after the hold began counts as a new attempt, so its success still lifts the hold, and so does a `flush()` or `close()` that sends during the hold.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/adapters/shared.ts`: `createBatchQueue` (line 894) owns the hold.
- `__tests__/adapters/shared.test.ts`: `describe('a Retry-After answer', ...)` at line 2792 holds every hold test.
- `apps/docs/content/adapters/overview.mdx`: lines 57 and 92 describe when the wait ends.

A batch, `src/adapters/shared.ts:651-659`:

```ts
/** Entries taken from the buffer for one request, kept until they end. */
interface Batch {
  /** Aborts this batch's request and retry sleep when it is given up. */
  controller: AbortController
  ended: boolean
  entries: LogEntry[]
  /** How many entries had left the buffer before this batch. */
  start: number
}
```

The hold's state, `src/adapters/shared.ts:919-923`. It records only when the hold ends:

```ts
/** Until then the queue starts no send on its own, as a `Retry-After` asked. */
let heldUntil = 0
const onHold = (): boolean => Date.now() < heldUntil
/** Whether the queue starts no send on its own except on its timer. */
const holdsOwnSends = (): boolean => onHold() || exitBudget.spent
```

`takeBatch`, `src/adapters/shared.ts:934-945`, builds each batch:

```ts
const takeBatch = (): Batch => {
  const entries = buffer.slice(0, maxPerRequest)
  buffer = buffer.slice(maxPerRequest)
  const batch = {
    controller: new AbortController(),
    ended: false,
    entries,
    start: taken
  }
  taken += entries.length
  return batch
}
```

`endBatch`, `src/adapters/shared.ts:998-1017`. Any delivery lifts the hold:

```ts
  const endBatch = (batch: Batch, end: BatchEnd): boolean => {
    if (batch.ended) {
      return false
    }
    batch.ended = true
    if (end.outcome === 'delivered' && onHold()) {
      heldUntil = 0
      if (timer) {
        // It was armed for the end of the hold.
        clearTimeout(timer)
        armTimer()
      }
    }
    ...
```

`runSend`, `src/adapters/shared.ts:1068-1092`. The `sleep` it hands to `input.send` is the wait before each retry; when it resolves, the next attempt starts (`attemptPost` at `:515-528` calls `await (input.sleep ?? sleepWithoutHolding)(delayMs)` and then `attemptPost(input, attempt + 1)`). The `catch` is where a hold begins:

```ts
  const runSend = async (batch: Batch, background: boolean): Promise<void> => {
    try {
      await Promise.resolve()
      if (batch.ended) {
        return
      }
      const { signal } = batch.controller
      const rejected = await input.send(batch.entries, {
        signal,
        sleep: ms => sleep(ms, signal)
      })
      endBatch(batch, { outcome: 'delivered', rejected: rejected || undefined })
    } catch (error) {
      const retryAfterMs =
        typeof error === 'object' && error !== null
          ? (error as { retryAfterMs?: unknown }).retryAfterMs
          : undefined
      if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {
        // A shorter answer from a request that was already in flight does not
        // cut short a longer hold.
        heldUntil = Math.max(
          heldUntil,
          Date.now() + Math.min(retryAfterMs, MAX_RETRY_HOLD_MS)
        )
      }
      ...
```

The existing test that encodes the wrong rule, `__tests__/adapters/shared.test.ts:2976-3014`, `'a delivery that lifts the hold lets the timer send again'`: it sends `a` and `b` together, rejects `a` with a one-hour hold, then resolves `b` (which was on the wire before the hold) and expects `c` to go out on the timer. After this plan that is exactly what must not happen, so Step 1 rewrites it. Its purpose, that a lifted hold re-arms the normal interval timer, stays.

The test style to copy is the other tests in that `describe`: `createBatchQueue` with a `send` that pushes the messages into `sends` and returns a promise the test settles; `waitFor` and `sleep` from `__tests__/_helpers/`; `quiet` and `entry` defined at the top of the file (lines 52-58 and 2780). A hold is set by rejecting with `Object.defineProperty(new Error('HTTP 429'), 'retryAfterMs', { value: 3_600_000 })`.

Repo conventions that apply here:

- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`. Do not name it anywhere in this change.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Hold tests | `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "Retry-After answer"` | all pass |
| Adapter tests | `cd packages/logixlysia && bun test __tests__/adapters` | 0 fail |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 (lint, changeset check, typecheck, build, tests) |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/adapters/shared.ts` (`Batch`, and in `createBatchQueue`: the hold state, `takeBatch`, `endBatch`, `runSend`)
- `packages/logixlysia/__tests__/adapters/shared.test.ts` (the `'a Retry-After answer'` describe only)
- `apps/docs/content/adapters/overview.mdx` (lines 57 and 92)
- `.changeset/fresh-delivery-lifts-hold.md` (create)

**Out of scope** (do NOT touch):

- How long a hold lasts, `MAX_RETRY_HOLD_MS`, `retryAfterOf`, `resolveRetryDelay`, `attemptPost`.
- `flush()` and `close()`: they keep sending during a hold.
- `drainUntil`, `push`, the exit-send code (`exitBudget`, `sendHeldEntries`): plans 311 and 312 change those.
- Any public type or option.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p20b-310-fresh-delivery-lifts-hold` from `origin/main`.
- Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `fix(adapters): stay away from a backend for as long as its Retry-After asks`.
- No attribution of any kind: no `Co-Authored-By`, no "Generated with" line, no mention of AI, agents, assistants, plans or plan numbers, in commits or in pull request text.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- One commit for source, tests, docs and changeset is fine: `fix(adapters): let only a request sent after a Retry-After end its wait`.
- Do not push and do not open a pull request unless the reviewer who dispatched you says so.

## Steps

### Step 1: Write the tests

In `__tests__/adapters/shared.test.ts`, inside `describe('a Retry-After answer', ...)`:

1. **New test** `'a delivery already on the wire when the 429 came does not lift the hold'`. Take the body of the current `'a delivery that lifts the hold lets the timer send again'` (line 2976) as it is: same queue options (`flushIntervalMs: 20, maxBatchSize: 10, maxConcurrentRequests: 2, maxEntriesPerRequest: 1`), push `a` and `b`, `waitFor` 2 sends, reject `answers[0]` with the one-hour `retryAfterMs`, `await sleep(10)`, `answers[1]?.resolve()`, `await sleep(10)`, push `c`. Then, instead of waiting for a third send: `await sleep(100)` (five timer intervals) and `expect(sends).toEqual(['a', 'b'])`. End the way `'a shorter Retry-After does not cut a longer hold short'` (line 3016) ends: `const closed = queue.close().catch(quiet)`, `await waitFor(() => sends.length === 3)`, resolve every answer, `await closed`.

2. **Rewrite** `'a delivery that lifts the hold lets the timer send again'` (keep the title) so the delivery that lifts the hold is sent after it began. Same queue options. Push `a`, `waitFor(() => sends.length === 1)`. Reject `answers[0]` with the one-hour hold, `await sleep(10)`. Push `b`, then `const flushed = queue.flush()`, `await waitFor(() => sends.length === 2)`, `answers[1]?.resolve()`, `await flushed`. Push `c`, `await waitFor(() => sends.length === 3)`, `expect(sends).toEqual(['a', 'b', 'c'])`. Resolve every answer, `await queue.close()`. (`c` goes out on the 20 ms timer, which proves the lift re-armed the interval timer rather than the one-hour one.)

3. **New test** `'a retry that starts after the hold began and is delivered lifts it'`. Same queue options, with this `send`, so `b`'s success comes from an attempt that starts after the hold:

   ```ts
   const gate: PromiseWithResolvers<void> = Promise.withResolvers()
   const answers: PromiseWithResolvers<void>[] = []
   const sends: string[] = []
   const queue = createBatchQueue({
     flushIntervalMs: 20,
     maxBatchSize: 10,
     maxConcurrentRequests: 2,
     maxEntriesPerRequest: 1,
     name: 'Test',
     onError: quiet,
     send: async (entries, retry) => {
       sends.push(entries.map(each => each.message).join(','))
       if (entries[0]?.message === 'b') {
         await gate.promise
         // The wait before a retry; the next attempt starts after it.
         await retry.sleep(1)
         return
       }
       const answer: PromiseWithResolvers<void> = Promise.withResolvers()
       answers.push(answer)
       return answer.promise
     }
   })
   ```

   Push `a` and `b`, `waitFor` 2 sends. Reject `answers[0]` with the one-hour hold, `await sleep(10)`, `gate.resolve()`, `await sleep(20)`. Push `c`, `await waitFor(() => sends.length === 3)`, `expect(sends).toEqual(['a', 'b', 'c'])`. Resolve every answer, `await queue.close()`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "Retry-After answer"` → test 1 fails (`sends` is `['a', 'b', 'c']`); tests 2 and 3 pass, as do all the other hold tests. If test 1 passes here, STOP: the bug did not reproduce.

### Step 2: Stamp each attempt and lift only for a fresh one

In `src/adapters/shared.ts`:

1. Add to `interface Batch` (line 652), after `entries`:

   ```ts
   /** `holdsBegun` when this batch's current attempt started. */
   holdsAtAttempt: number
   ```

2. In `createBatchQueue`, next to `heldUntil` (line 920), add a counter. A counter, not a time, so two events in the same millisecond still order:

   ```ts
   /** How many `Retry-After` answers have set the hold so far. */
   let holdsBegun = 0
   ```

3. In `takeBatch`, add `holdsAtAttempt: holdsBegun` to the batch object.
4. In `runSend`, re-stamp the batch when a retry's wait ends, because the next attempt starts then. Replace `sleep: ms => sleep(ms, signal)` with:

   ```ts
   sleep: async ms => {
     await sleep(ms, signal)
     batch.holdsAtAttempt = holdsBegun
   }
   ```

5. In `runSend`'s `catch`, inside `if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {`, add `holdsBegun += 1` before `heldUntil = Math.max(...)`. Every such answer counts, even one that does not lengthen the hold: a request already on the wire when it came is still stale.
6. In `endBatch`, change the lift condition to:

   ```ts
       // A request already on the wire when the hold began says nothing
       // about the backend's answer to a request sent after it.
       if (
         end.outcome === 'delivered' &&
         onHold() &&
         batch.holdsAtAttempt === holdsBegun
       ) {
   ```

   The body of the `if` stays as it is.

Read the code once more for one interaction: a `flush()` or `close()` that sends during a hold calls `startSend`, so its batch is built by `takeBatch` after the hold began and carries the current `holdsBegun`. Its delivery still lifts the hold, as test 2 checks.

**Verify**: `bun run typecheck` → exit 0. `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "Retry-After answer"` → all pass, tests 1 to 3 included. `cd packages/logixlysia && bun test __tests__/adapters` → 0 fail.

### Step 3: Prove the test fails on `main`'s source

With the change committed or staged, put `main`'s source back for one run:

```sh
git show origin/main:packages/logixlysia/src/adapters/shared.ts > packages/logixlysia/src/adapters/shared.ts
cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "does not lift the hold"; cd ../..
git checkout HEAD -- packages/logixlysia/src/adapters/shared.ts
```

**Verify**: the middle command reports 1 fail; after the `git checkout`, `git status --short packages/logixlysia/src` prints nothing (if you had only staged, use `git checkout -- packages/logixlysia/src/adapters/shared.ts` instead of `HEAD`, then check the diff is your change). Record the failing output for your report.

### Step 4: Docs and changeset

`apps/docs/content/adapters/overview.mdx`:

- Line 57, the "Retries" bullet: replace "Only a `flush()`, a `close()` or the send before a process exits sends during the wait, and a delivered batch ends it." with "Only a `flush()`, a `close()` or the send before a process exits sends during the wait. A batch delivered by a request that started after the `Retry-After` arrived ends it; a request that was already on the wire carries on but does not."
- Line 92: replace "until the wait ends or a batch is delivered" with "until the wait ends or a request sent after it began is delivered".

Create `.changeset/fresh-delivery-lifts-hold.md`:

```md
---
'logixlysia': patch
---

With `maxConcurrentRequests` above 1, a request that was already on the wire when a backend answered `429` with `Retry-After` no longer ends the wait when it succeeds. Only a request that started after the `Retry-After` arrived, such as a retry, a `flush()` or a `close()`, ends it early, so the adapters stay away for as long as the backend asked.
```

**Verify**: `bun run format && bun run lint` → exit 0. `grep -n "does not\." apps/docs/content/adapters/overview.mdx` prints line 57.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- New `'a delivery already on the wire when the 429 came does not lift the hold'`: fails on `main`, passes after.
- Rewritten `'a delivery that lifts the hold lets the timer send again'`: a delivery sent through `flush()` during the hold still lifts it and re-arms the interval timer.
- New `'a retry that starts after the hold began and is delivered lifts it'`: guards the re-stamp in the retry `sleep`. It passes on `main` too; it fails if Step 2.4 is left out.
- Every other test in `describe('a Retry-After answer', ...)` passes unchanged.

## Done criteria

- [ ] `grep -n "holdsBegun" packages/logixlysia/src/adapters/shared.ts` prints at least five lines
- [ ] `cd packages/logixlysia && bun test __tests__/adapters` reports 0 fail
- [ ] Step 3 showed the new test failing on `main`'s `shared.ts`
- [ ] `.changeset/fresh-delivery-lifts-hold.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

Stop and report back (do not improvise) if:

- The excerpts of `Batch`, `takeBatch`, `endBatch` or `runSend` do not match the live code.
- Test 1 passes before Step 2.
- An existing test outside `describe('a Retry-After answer', ...)` fails after Step 2, for example in `__tests__/adapters/concurrent-requests.test.ts`, `flush-and-close.test.ts` or `__tests__/plugin/shutdown-deadline.test.ts`. Report its name; do not change it.
- The fix seems to need a change to `flush()`, `close()`, `drainUntil` or a public type.
- A step's verification fails twice after a reasonable fix attempt.

## Maintenance notes

- The rule is now: a hold ends at its time, or when an attempt that started after the latest `Retry-After` is delivered. A new place that starts a request for a batch, other than `takeBatch` and a retry's `sleep`, must stamp `holdsAtAttempt` too.
- A `413` split sends its second half without a retry `sleep`, so it keeps the stamp of the whole batch. If a hold began between the halves, the second half's success does not lift it. That errs toward waiting, which is the safe side.
- A reviewer should check that `holdsBegun` goes up for every `Retry-After` answer, including a shorter one that does not lengthen the hold.
