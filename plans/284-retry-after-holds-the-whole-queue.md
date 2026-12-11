# Plan 284: A `Retry-After` holds the adapter's queue, not only the batch that got it

> **Numbering**: this plan was written before the second set was renumbered. 255 is a draft that the first set's plan 261 replaced, and 265 is plan 285. The first set's plan 268, which added concurrent sends, merged before this one, and the hold was ported onto it.

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters/shared.test.ts apps/docs/content/adapters/overview.mdx` Plans 255 and 265 also edit `attemptPost` in `shared.ts`; if they merged first, the lines around the error body read moved. Compare the "Current state" excerpts for `resolveRetryDelay`, the `retryable` branch and `createBatchQueue` against the live code; those are the parts this plan changes. A mismatch there is a STOP condition. A difference only in how the error body is read (a `previewOf` helper, a `partial` hook) is expected and fine.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: MED
- **Depends on**: none (merge after 255 and 265 if they are open, to keep conflicts in `attemptPost` small)
- **Category**: bug
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

A backend that is over quota answers `429` (or `503`) with `Retry-After`, telling the client how long to stay away. Today the HTTP adapters honor that header only for the next retry of the same batch, capped at 30 seconds, and then the next batch goes out at once. A probe at `1f3f0d3` against a server answering `429` with `Retry-After: 3600` (`retries: 0`, `maxBatchSize: 5`, `flushIntervalMs: 50`) made 9 requests in about one second. With the default `retries: 2`, each batch also sleeps 30 s twice before failing, so a long quota window turns into a steady stream of requests the backend has asked not to receive, and can prolong a rate-limit ban.

After this plan:

1. A `Retry-After` longer than the 30-second retry cap ends that batch's retries at once (the batch fails as `send-failed`, as it would after its retries), instead of retrying before the backend said to.
2. A batch that fails with a `Retry-After` sets a hold on its queue until that time (at most one hour). While the hold lasts, the queue starts no send on its own: entries wait in the buffer, the existing waiting bound (`maxPendingBatches × maxBatchSize`) drops and reports what does not fit as `queue-full`, and the interval timer fires again when the hold ends.
3. An explicit `flush()` or `close()` still sends at once, as today, so neither waits out an hour-long hold. Any delivered batch lifts the hold.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/adapters/shared.ts` — the send path every HTTP adapter shares: `resolveRetryDelay` (line 313), `attemptPost` (line 453), `createBatchQueue` (line 656), `createAdapterTransport` (line 1066).
- `__tests__/adapters/shared.test.ts` — tests. `describe('postWithRetry', ...)` at line 699 (see `'honors Retry-After on 429'`, line 770), `describe('resolveRetryDelay', ...)` at line 1087, `describe('onDropped', ...)` at line 2048, `describe('createHttpTransport', ...)` at line 1800.
- `apps/docs/content/adapters/overview.mdx:57` — the "Retries" bullet; it does not mention `Retry-After` today.

Constants, `src/adapters/shared.ts:23-26`:

```ts
const MAX_RETRY_AFTER_MS = 30_000
/** `setTimeout` runs a timer above 2^31 - 1 ms after 1 ms. */
const MAX_TIMER_DELAY_MS = 2_147_483_647
const MILLIS_PER_SECOND = 1000
```

Reading the header, `src/adapters/shared.ts:295-325`:

```ts
const parseRetryAfterMs = (value: string): number | undefined => {
  // delta-seconds or an HTTP date; a date in the past gives undefined
  ...
}

export const resolveRetryDelay = (
  response: Response | undefined,
  attempt: number
): number => {
  const header = response?.headers.get('retry-after')
  const retryAfterMs = header ? parseRetryAfterMs(header) : undefined
  if (retryAfterMs !== undefined) {
    return Math.min(Math.max(retryAfterMs, 0), MAX_RETRY_AFTER_MS)
  }
  return (
    RETRY_BASE_DELAY_MS * (attempt + 1) * (RETRY_JITTER_MIN + Math.random())
  )
}
```

The retry decision at the end of `attemptPost`, `src/adapters/shared.ts:453-468` and `:500-520`:

```ts
const attemptPost = async (
  input: PostWithRetryInput,
  attempt: number
): Promise<RejectedEntries | undefined> => {
  const retryOrRethrow = async (
    error: Error,
    delayMs: number
  ): Promise<RejectedEntries | undefined> => {
    if (attempt >= input.retries || input.signal?.aborted) {
      throw error
    }
    await (input.sleep ?? sleepWithoutHolding)(delayMs)
    return attemptPost(input, attempt + 1)
  }
  ...
  const body = await readErrorPreview(response)
  const detail = sanitizeLogText(body.slice(0, ERROR_BODY_PREVIEW_LENGTH))
  // Not enumerable, so the error a user's onError or stderr sees is unchanged.
  const httpError = Object.defineProperty(
    new Error(
      `[logixlysia] ${input.name} transport: HTTP ${response.status}${
        detail ? ` — ${detail}` : ''
      }`
    ),
    'status',
    { value: response.status }
  )
  const retryable =
    response.status === HTTP_REQUEST_TIMEOUT ||
    response.status === HTTP_TOO_MANY_REQUESTS ||
    response.status >= HTTP_SERVER_ERROR_MIN
  if (!retryable) {
    throw httpError
  }
  return retryOrRethrow(httpError, resolveRetryDelay(response, attempt))
}
```

`postSplittingOn413` (line 535) rethrows any non-413 error unchanged, so a property set on `httpError` reaches the queue.

The queue, `createBatchQueue` (`src/adapters/shared.ts:656-1001`). The parts this plan touches:

```ts
// :729-744
const endBatch = (batch: Batch, end: BatchEnd): boolean => {
  if (batch.ended) {
    return false
  }
  batch.ended = true
  settled += batch.entries.length
  if (end.outcome === 'failed') {
    notifyDropped(input.onDropped, batch.entries.length, 'send-failed')
  } else if (end.outcome === 'delivered' && end.rejected) {
    reportRejected(batch.entries.length, end.rejected)
  }
  return true
}

// :792-817
const runSend = async (batch: Batch, background: boolean): Promise<void> => {
  sending = batch
  try {
    await Promise.resolve()
    const rejected = await input.send(batch.entries, {
      signal: closing.signal,
      sleep
    })
    endBatch(batch, { outcome: 'delivered', rejected: rejected || undefined })
  } catch (error) {
    if (endBatch(batch, { outcome: 'failed' })) {
      if (!background) {
        throw error
      }
      report(error)
    }
  } finally {
    sending = undefined
    inFlight = undefined
    if (buffer.length >= input.maxBatchSize) {
      inFlight = runSend(takeBatch(), true)
    }
    reportDropped()
  }
}

// :878-889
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

// :976-999
const push = (entry: LogEntry): Promise<void> | undefined => {
  if (closed) {
    notifyDropped(input.onDropped, 1, 'closed')
    return
  }
  if (inFlight && buffer.length >= maxWaiting) {
    dropped += 1
    notifyDropped(input.onDropped, 1, 'queue-full')
    if (!evictQuieter(entry.level)) {
      return
    }
    // The evicted entry leaves the queue unsent, so a pending flush target must not be satisfied by it.
    accepted -= 1
  }
  buffer.push(entry)
  accepted += 1
  if (!timer) {
    armTimer()
  }
  if (buffer.length >= input.maxBatchSize) {
    return inFlight ? undefined : drain()
  }
}
```

The sends a queue starts on its own are: `push` reaching `maxBatchSize` (`drain()` at line 996), the chained send in `runSend`'s `finally` (line 811), and the interval timer (`flushFromTimer`). `flush()` and `close()` call `drain` directly; they are the explicit ones and stay as they are.

Note the waiting bound in `push` applies only while a send is in flight (`inFlight && ...`). During a hold nothing is in flight, so the condition must also hold while held, or the buffer would grow without bound for the whole hour.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts` | all pass |
| All adapter tests | `cd packages/logixlysia && bun test __tests__/adapters` | all pass |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| API snapshots | `cd packages/logixlysia && bun run build && bun test __tests__/api` | all pass (no public type changes expected) |
| Everything | `bun run check` | exit 0 |

## Scope

**In scope**:

- `packages/logixlysia/src/adapters/shared.ts`
- `packages/logixlysia/__tests__/adapters/shared.test.ts`
- `apps/docs/content/adapters/overview.mdx`
- `.changeset/retry-after-holds-the-queue.md` (create)

**Out of scope**:

- Any new option, and any change to `BatchTransportOptions` or `HttpTransportInput`.
- `resolveRetryDelay`'s 30-second cap for an in-batch retry, and its existing tests at line 1087.
- `flush()` and `close()` behaviour: they keep sending at once. Do not make them wait for a hold.
- The `MAX_RETRY_AFTER_MS` value.
- Adapter files (`src/*.ts` other than `adapters/shared.ts`).

## Git workflow

- Branch `improve/p19b-284-retry-after-holds-queue` from `origin/main`.
- Conventional Commits, no attribution trailers of any kind. Subject example: `fix(adapters): hold the queue for a Retry-After instead of only the batch`. The body says why.
- Failing tests land with the fix or before it. Docs and changeset may be a separate `docs(adapters): ...` commit or join the fix.
- No mention of AI, agents, assistants, plans or plan numbers anywhere.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do not push, do not open a pull request, do not edit `plans/`.

## Steps

### Step 1: Write the failing tests

All through the public `createHttpTransport` with `stubFetch` from `__tests__/adapters/helpers.ts` (a stubbed answer can set `headers: { 'retry-after': '...' }`, as `'honors Retry-After on 429'` at line 770 does). Put them in a new `describe('a Retry-After answer', ...)` near `describe('a failed send', ...)` (line 466). Use `onError: () => {}` so nothing prints, and `waitFor` / `sleep` from `__tests__/_helpers/` as the file already does. A `transport.log(...)` that fills a batch returns the promise of the send it starts, and that promise rejects on the `429`: write such calls as `transport.log(...)?.catch(() => {})`, or the run reports an unhandled rejection.

1. `'a Retry-After above 30 seconds ends the batch without retrying'` — stub `{ status: 429, headers: { 'retry-after': '3600' } }`, `retries: 2`. `transport.log(...)`, then `await transport.flush().catch(e => e)`. Expect exactly 1 fetch call, the flush rejected with a message containing `HTTP 429`, and the test finishing well under 30 s (it should take milliseconds).
2. `'no send starts on its own while the hold lasts'` — stub answers `[{ status: 429, headers: { 'retry-after': '3600' } }, { status: 200 }]`, options `{ retries: 0, maxBatchSize: 2, flushIntervalMs: 10 }`. Log 2 entries, `waitFor` 1 call. Log 2 more (reaches `maxBatchSize`), `await sleep(100)` (ten timer intervals). Expect still 1 call.
3. `'flush() still sends during a hold, and a delivery lifts it'` — continue the setup of test 2 in its own test: after the 429, `await transport.flush()` resolves, calls are 2. Then log 2 more entries and `waitFor` 3 calls (the hold is lifted, so the batch-size trigger sends again).
4. `'the hold ends when Retry-After says'` — stub `[{ status: 429, headers: { 'retry-after': '1' } }, { status: 200 }]`, `{ retries: 0, maxBatchSize: 2, flushIntervalMs: 10 }`. Log 2, `waitFor` 1 call, log 2 more, `await sleep(300)` → still 1 call; then `await sleep(900)` and `await waitFor(() => stub.calls.length === 2)` and expect 2 calls. `waitFor` (`__tests__/_helpers/wait-for.ts`) takes only a predicate and gives up after one second, so the `sleep(900)` before it is what covers the rest of the one-second hold.
5. `'entries beyond the waiting bound are dropped during a hold'` — stub the 3600 answer, options `{ retries: 0, maxBatchSize: 1, maxPendingBatches: 2, flushIntervalMs: 10, onDropped }`. Log 1, `waitFor` 1 call and the `send-failed` drop. Then log 4 more entries at the same level. Expect `onDropped` to have received `{ count: 1, reason: 'queue-full' }` twice (2 fit under `maxPendingBatches × maxBatchSize`), and fetch still called once.
6. `'a Retry-After within 30 seconds still retries the same batch'` — the existing `'honors Retry-After on 429'` (line 770) covers this; keep it unchanged and make sure it passes.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "Retry-After answer"` → tests 1, 2, 4 and 5 fail (1 makes 3 calls and takes 60 s or times out; 2 and 4 see extra calls; 5 sees no `queue-full`). Test 3 may pass or fail; either is fine before Step 3. If test 1 times out at bun's default 5 s, that is its expected failure.

### Step 2: Carry the hint on the error, and stop retrying past the cap

In `src/adapters/shared.ts`:

1. Add a small reader next to `resolveRetryDelay`, and use it inside `resolveRetryDelay` so the header is parsed in one place:

   ```ts
   /** The delay a `Retry-After` header asks for, uncapped; `undefined` without one. */
   const retryAfterOf = (
     response: Response | undefined
   ): number | undefined => {
     const header = response?.headers.get('retry-after')
     const ms = header ? parseRetryAfterMs(header) : undefined
     return ms === undefined ? undefined : Math.max(ms, 0)
   }
   ```

   `resolveRetryDelay` keeps its signature, behaviour and export.

2. In `attemptPost`, after `retryable` is known and before `retryOrRethrow(...)`: read `const retryAfterMs = retryAfterOf(response)`. When it is defined, define a second non-enumerable property on `httpError`, `retryAfterMs`, the same way `status` is defined (so `onError`, stderr and `inspect` output do not change). When `retryAfterMs > MAX_RETRY_AFTER_MS`, `throw httpError` instead of retrying. Otherwise return `retryOrRethrow(httpError, resolveRetryDelay(response, attempt))` as today.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts -t "Retry-After"` → test 1 passes; `'honors Retry-After on 429'` and the `resolveRetryDelay` tests pass.

### Step 3: Hold the queue

In `createBatchQueue`:

1. Add a constant at the top of the file next to `MAX_RETRY_AFTER_MS`: `const MAX_RETRY_HOLD_MS = 3_600_000` with a one-line doc comment saying it bounds how long a `Retry-After` holds a queue.
2. Add state `let heldUntil = 0` and `const held = (): boolean => Date.now() < heldUntil`.
3. In `runSend`'s `catch`, before `endBatch`, read the hint from the error: `const hint = (error as { retryAfterMs?: unknown })?.retryAfterMs` (guard `typeof error === 'object' && error !== null` first, as the file does elsewhere); when it is a number above 0, set `heldUntil = Date.now() + Math.min(hint, MAX_RETRY_HOLD_MS)`.
4. In `endBatch`, when `end.outcome === 'delivered'`, set `heldUntil = 0`.
5. In `runSend`'s `finally`, chain the next send only when not held: `if (buffer.length >= input.maxBatchSize && !held())`.
6. `armTimer` takes an optional delay: `const armTimer = (delayMs = input.flushIntervalMs): void => { ... }`. In `flushFromTimer`, before `drain()`: when `held()`, re-arm with `armTimer(Math.min(heldUntil - Date.now(), MAX_TIMER_DELAY_MS))` and return. The timer stays unref'd, so a hold never keeps a finished process alive.
7. In `push`: the waiting bound applies while held too: `if ((inFlight || held()) && buffer.length >= maxWaiting)`. The size trigger does not start a send while held: `return inFlight || held() ? undefined : drain()`.

`flush()`, `close()`, `drainUntil` and `abandon` are unchanged.

Check one interaction by reading the code: when `flushFromTimer` returns early during a hold, `timer` holds the new timer, so `push`'s `if (!timer) armTimer()` does not arm a second one.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts` → all pass, including tests 1 to 5. Then `cd packages/logixlysia && bun test __tests__/adapters` → all pass.

### Step 4: Docs and changeset

`apps/docs/content/adapters/overview.mdx:57`, the "Retries" bullet: after the first sentence, add: "A `Retry-After` header on such a response sets the wait before the retry, up to 30 seconds; a longer one ends that batch's retries, and the adapter then starts no send of its own until that time has passed (at most one hour), keeping new entries within the waiting bound below. A `flush()` or `close()` still sends at once, and a delivered batch ends the wait."

Create `.changeset/retry-after-holds-the-queue.md`:

```md
---
'logixlysia': patch
---

When a backend answers `429` or `503` with a `Retry-After` header, the HTTP adapters now stay away for that long. A `Retry-After` above 30 seconds no longer leads to retries of the same batch before then: the batch fails at once and is reported as `send-failed`. After a batch fails with `Retry-After`, the adapter starts no send on its own until that time has passed (at most one hour). New entries wait, and those beyond `maxPendingBatches × maxBatchSize` are dropped and reported as `queue-full`. An explicit `flush()` or `close()` still sends at once, and a delivered batch ends the wait.
```

**Verify**: `bun run format && bun run lint` → exit 0.

### Last step: full checks

**Verify**: `bun run check` → exit 0. Also `cd packages/logixlysia && bun run build && bun test __tests__/api` → all pass with no snapshot change (no public type changed).

## Test plan

- Five new tests in `__tests__/adapters/shared.test.ts` under `describe('a Retry-After answer', ...)`, listed in Step 1.
- Existing `'honors Retry-After on 429'` (line 770) and `describe('resolveRetryDelay', ...)` (line 1087) unchanged and passing.
- Pattern: `describe('a failed send', ...)` (line 466) for a transport built on `stubFetch`; `describe('onDropped', ...)` (line 2048) for drop assertions.

## Done criteria

- [ ] `grep -n "MAX_RETRY_HOLD_MS" packages/logixlysia/src/adapters/shared.ts` prints at least two lines
- [ ] `grep -n "retryAfterMs" packages/logixlysia/src/adapters/shared.ts` prints lines in `attemptPost` and in `createBatchQueue`
- [ ] `cd packages/logixlysia && bun test __tests__/adapters` reports 0 fail
- [ ] `.changeset/retry-after-holds-the-queue.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

- The excerpts for `resolveRetryDelay`, the `retryable` branch, `runSend`, `flushFromTimer`, `armTimer` or `push` do not match the live code.
- An existing test in `__tests__/adapters/` or `__tests__/plugin/` fails and passing it would need `flush()` or `close()` to respect the hold.
- A test that awaits `flush()` hangs: the hold must never block an explicit flush. Report which path waited.
- Test 4 is flaky across three runs (passes, then fails on timing). Report the timings rather than widening sleeps past 3 s.
- The fix seems to need a new option or a change to a public type.
- A step's verification fails twice after a reasonable fix attempt.

## Maintenance notes

- The hold is per queue, so per transport instance. Two transports pointed at the same backend hold separately; that is fine for now.
- A reviewer should check that every send the queue starts on its own checks `held()` (the `push` size trigger, the `runSend` chain, the timer) and that `flush()` and `close()` do not.
- If a later change makes `flush()` wait for a hold, it must stay bounded by `flushTimeoutMs` and the flush signal.
- `MAX_RETRY_HOLD_MS` (one hour) is a guard against a nonsense header (`Retry-After: 99999999`). It is a judgment call, not a vendor number.
