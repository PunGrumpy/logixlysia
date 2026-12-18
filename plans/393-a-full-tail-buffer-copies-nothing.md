# Plan 393: Once a request's tail buffer is full, more lines cost nothing

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/sampling/index.ts packages/logixlysia/src/logger/emit.ts`. A mismatch with the excerpts below is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: perf · **Depends on**: none
- **Branch**: `improve/p22b-393-a-full-tail-buffer-copies-nothing`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

With `sampling.tail`, a line the head rate drops is held until the request ends, up to `maxBufferedPerRequest` lines. The cap is checked after the line and its whole context have been deep-copied, so every line past the cap is copied and then thrown away. Measured at `ccd2e16`: a request with a 200-field context and 5,000 `log.debug` calls takes 6.6 ms with head sampling only and 1,970 ms once `tail` is set, and the cost is the same at `maxBufferedPerRequest: 0`. The docs say the cap protects against "a pathological handler"; it bounds memory and not CPU.

## Current state

`packages/logixlysia/src/logger/emit.ts:299-313`:

```ts
if (decision === 'buffer') {
  let captured: Record<string, unknown>
  try {
    captured = captureLogData(data, contextStore.peekContext(request))
  } catch (error) { ... return 'dropped' }
  sampling.buffer(request, { data: captured, ... })
  return 'buffered'
}
```

`packages/logixlysia/src/sampling/index.ts:197-222`: `buffer(key, record)` returns without pushing when `bucket.length >= maxBuffered`; `decide(level, key)` ends with `return tail && inFlight.has(key) ? 'buffer' : 'drop'`. `SamplingRuntime` is the exported interface for both. Tests: `__tests__/sampling/plugin.test.ts`, `__tests__/sampling/*.test.ts`.

## Scope

In: `src/sampling/index.ts`, `src/logger/emit.ts` only if needed, sampling tests, a changeset. Out: the `SamplingRuntime` method list (add none), what a rescued request writes, `captureLogData`.

## Steps

1. Test first, red on `main`'s source. Do not assert wall-clock time. Count the copies: give the request a context field with a getter (or a `toJSON`) that increments a counter, log more lines than the cap, and assert the counter stops at the cap. Cover `maxBufferedPerRequest: 0`.
2. Make `decide` answer `'drop'` when that request's bucket is already full, so `emit` never copies. A rescued request (an error or a slow response at the end) must write exactly the lines it writes today: the first `maxBuffered` ones. The existing tests pass unchanged.
3. Read `features/sampling.mdx` where it describes the cap and correct it only if a sentence is now wrong.

## Changeset (patch)

Say that with tail sampling, lines past `maxBufferedPerRequest` are no longer copied before being dropped.

## Delivery

Follow the Delivery section of `plans/390-trace-and-span-ids-are-not-masked-as-cards.md`. It is the same for every plan in this set.
