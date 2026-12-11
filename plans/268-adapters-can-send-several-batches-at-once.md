# Plan 268: Adapters can send several batches at once, with `maxConcurrentRequests`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 388c1b6..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters/shared.test.ts packages/logixlysia/__tests__/adapters/flush-and-close.test.ts apps/docs/content/adapters/overview.mdx` Anything that does not match the excerpts below is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `388c1b6`, 2026-12-11

## Why this matters

Every HTTP adapter shares one batching queue that sends one request at a time. The next batch starts only when the current request returns, and while it is out at most `maxPendingBatches × maxBatchSize` entries (640 by default) wait; later ones are dropped as `queue-full`. Delivery is therefore capped near `maxEntriesPerRequest / RTT`. Measured with a local `Bun.serve` that adds 200 ms per request: 3000 records/s for 3 s delivered 7400 of 9000 (18% dropped); with Sentry's 100-entry cap, 1000 records/s lost 31%. A cross-region backend with Sentry tops out near 500 records/s.

After this plan, every adapter accepts `maxConcurrentRequests` (default `1`, at most `16`). With `N > 1`, up to `N` batches are on the wire at once, so the cap rises about `N`-fold. The default keeps today's one-at-a-time behavior and ordering exactly.

## Current state

Paths below are relative to `packages/logixlysia/`. Line numbers are at `388c1b6`.

- `src/adapters/shared.ts` — `BatchTransportOptions` (37-103), `createBatchQueue` (661-1007), `createAdapterTransport` option validation (1085-1189).
- The queue keeps one send: `let inFlight: Promise<void> | undefined` and `let sending: Batch | undefined` (676-678). `runSend`'s `finally` (814-821) clears both and starts the next batch only if a full one waits:

```ts
    } finally {
      sending = undefined
      inFlight = undefined
      if (buffer.length >= input.maxBatchSize) {
        inFlight = runSend(takeBatch(), true)
      }
      reportDropped()
    }
```

- `flush()`/`close()` wait in `drainUntil(target)` (839-874) until `settled >= target`, where `target` is `accepted` at call time and `settled` counts entries whose batch ended. With one send at a time batches end in order, so a count is enough. With several in flight a later batch can end first, so a count would let a flush return before an earlier batch ended: the target must be a position in the stream instead.
- `push` (982-1004) drops as `queue-full` when `inFlight && buffer.length >= maxWaiting`, and returns `drain()` for a full batch only when nothing is in flight.
- `abandon` (915-931) gives up the buffer and `sending`, then aborts `closing`, the signal every request and retry sleep shares.
- Validation: `positiveInteger(name, value)` throws `` `${name} must be a positive integer, got ${value}` `` (1085-1093).
- Docs: `apps/docs/content/adapters/overview.mdx` shared options table (lines 66-76), valid values table (80-86), and the paragraph "Requests are sent one at a time, ..." (line 90).

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install` | exit 0 |
| Focused tests | `cd packages/logixlysia && bun test __tests__/adapters` | all pass |
| API snapshots | `cd packages/logixlysia && bun test __tests__/api --update-snapshots` | only the new option in the diff |
| Full gate | `bun run check` (repo root) | exit 0 |

## Scope

**In scope**:

- `packages/logixlysia/src/adapters/shared.ts`
- `packages/logixlysia/__tests__/adapters/concurrent-requests.test.ts` (create)
- `packages/logixlysia/__tests__/api/__snapshots__/*` (refresh only; at `388c1b6` they do not list `BatchTransportOptions` members, so expect no diff)
- `apps/docs/content/adapters/overview.mdx`
- `.changeset/adapters-can-send-several-batches-at-once.md` (create)

**Out of scope**:

- `src/desertant.ts` — it has its own delivery loop, not this queue.
- Any change in behavior at the default of `1`; every existing adapter test must pass unchanged.

## Steps

### Step 1: Track several sends and a stream position

In `createBatchQueue`:

- Add `maxConcurrentRequests?: number` to its input.
- Replace `inFlight` and `sending` with `const inFlight = new Map<Batch, Promise<void>>()` (batch to its settled promise). Give `Batch` a `start` field: the number of entries taken from the buffer before it.
- Replace `accepted`/`settled` with `taken`, the count of entries that left the buffer (taken into a batch, or given up by `abandon`). A flush target is `taken + buffer.length` at call time. It is reached when `taken >= target` and no unended batch in `inFlight` has `start < target`. Eviction no longer adjusts a counter: it removes one waiting entry and appends one, so the buffer length and every target stay as they were.
- `runSend`'s `finally`: delete its batch from `inFlight`, then start background sends while a full batch waits and a slot is free.
- `drainUntil`: loop until the target is reached; each round, start foreground sends for the buffer while slots are free, then wait for the first send in flight to settle or the signal to abort. A foreground send's failure is thrown to the caller once the loop ends, and is reported like a background failure if the caller stopped waiting.
- `push`: queue-full when `inFlight.size > 0 && buffer.length >= maxWaiting` (unchanged meaning); return `drain()` for a full batch when a slot is free.
- `abandon`: end every unended batch in `inFlight` as `closed`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters` → all pass, no test edited.

### Step 2: The option

Add `maxConcurrentRequests?: number` to `BatchTransportOptions` with a JSDoc that says the default, the cap and that order across batches is not kept above `1`. Validate in `createAdapterTransport`: an integer from 1 to 16, else throw `maxConcurrentRequests must be an integer from 1 to 16, got <value>`. Pass it to `createBatchQueue`.

**Verify**: `bun test __tests__/api --update-snapshots`; `git diff __tests__/api` is empty or shows only the new option.

### Step 3: Tests, docs, changeset

Tests in a new `__tests__/adapters/concurrent-requests.test.ts` (pattern: `__tests__/adapters/flush-and-close.test.ts` and `holdFetch` from `__tests__/adapters/helpers.ts`, whose requests stay open until the test answers them):

- A server that holds every request until released, counting requests open at once: with `maxConcurrentRequests: 4` and a small `maxPendingBatches`, a burst is delivered whole and the server saw 4 open at once; the same burst with the default drops entries as `queue-full` and never sees more than 1 open.
- `flush()` and `close()` resolve only after every batch in flight has ended, including one that finishes last.
- A batch that fails while others succeed reports `send-failed` for its own entries only, and a `flush()` that started it rejects.
- `close()` with a deadline gives up every batch in flight, in one `onDropped` call.
- Validation: `0`, `17`, `1.5`, `NaN` throw; `1` and `16` do not.

Docs: add the row to both tables in `overview.mdx` and rewrite the "Requests are sent one at a time" sentence. Changeset: `'logixlysia': minor`.

**Verify**: `bun run check` → exit 0.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] New tests fail on `388c1b6` (option ignored, so at most 1 request open) and pass on the branch
- [ ] Every existing adapter test passes unedited
- [ ] `git diff --stat origin/main...HEAD` lists only in-scope files

## STOP conditions

- The default of `1` changes the outcome of any existing test.
- Keeping `flush()` correct needs a change to `LogEntry` or another public type besides the new option.
- The queue cannot hold several sends without replacing `createBatchQueue` wholesale.

## Maintenance notes

- Above `1`, batches can arrive out of order; a backend that orders by arrival will show it. The record's own timestamp is unchanged.
- `closing` is one signal for all sends, so a close at its deadline aborts every request and retry sleep at once. Keep it that way if per-batch cancellation is ever added.
- Review the reached-target rule in `drainUntil` closely: it is what keeps `flush()` honest when a later batch ends first.
