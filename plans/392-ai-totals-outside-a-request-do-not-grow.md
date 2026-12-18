# Plan 392: AI calls outside a request do not pile up in memory

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/ai.ts packages/logixlysia/src/context/storage.ts`. A mismatch with the excerpts below is a STOP condition.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: bug (leak, since 6.19/6.20) · **Depends on**: none
- **Branch**: `improve/p22b-392-ai-totals-outside-a-request-do-not-grow`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

`aiMiddleware(useLogger)` and `aiTelemetry(useLogger)` keep running totals per logger object in a `WeakMap`. Outside a request (a cron job, a queue worker, startup code) `useLogger()` returns one shared no-op logger, and a resolver that throws or returns nothing gives the shared `NO_LOG`. Those objects live for the whole process, so their totals never go away. Since `toolCalls` (#838) and `tools` (#914) the totals hold lists, and each fold copies the whole list: measured at `ccd2e16`, 40,000 `wrapGenerate` calls leave 40,000 entries, and the cost of one tool call rises from 28 µs to 344 µs after 60,000. No line is ever written from these totals. An earlier pass rejected this finding because the totals were "one map of at most twelve keys"; the lists make that false.

## Current state

`packages/logixlysia/src/ai.ts`:

```ts
// :88
const totals = new WeakMap<object, Totals>()
// :98-104, inside foldMetrics, for the list fields
total.set(key, [...(Array.isArray(previous) ? previous : []), ...entries])
// :224
const NO_LOG: AILog = {
  info: recordNothing,
  mergeContext: recordNothing,
  warn: recordNothing
}
```

`foldInto(scope, metrics)` (~127) reads and writes `totals`. `resolveLog` (~230) returns `NO_LOG` when the resolver throws or returns a non-object. `src/context/storage.ts:92-100` `useLogger()` returns `noopRequestLogger` when there is no request. `src/context/line-settled.ts` shows how the package marks a logger with a `Symbol.for(...)` property that `ai.ts` reads without importing the plugin. Tests: `__tests__/ai/middleware.test.ts`, `__tests__/ai/telemetry*.test.ts` if present (`ls __tests__/ai`).

## Scope

In: `src/ai.ts`, `src/context/storage.ts` (only to mark the no-op logger) and a small shared symbol file next to `line-settled.ts` if you need one, tests under `__tests__/ai`, a changeset. Out: the fold rules for a real request logger, the shape of the `ai` field, `mergeAIMetrics`'s public signature.

## Steps

1. Test first, red on `main`'s source: 2,000 model calls with tool calls through the middleware bound to `useLogger` outside a request, then one more call whose folded value you read by temporarily replacing the no-op logger's `mergeContext` (restore it in `finally`). On `main` the list has 2,001 entries. Assert it does not grow with the number of earlier calls. Same for a resolver that throws.
2. Do not keep totals for a logger that never writes: skip the fold (or fold into a throwaway map) when the target is `NO_LOG` or the plugin's no-op logger. Mark the no-op logger so `ai.ts` can tell without importing plugin internals in a way that breaks the `logixlysia/ai` entry's independence (check how `LINE_SETTLED` does it).
3. Keep a real request's or job's totals exactly as they are: the existing tests pass unchanged.
4. Do not add a cap on the lists in this plan. If you find a long-lived real logger whose lists can grow without bound, describe it in the report.

## Changeset (patch)

Say that AI calls made outside a request no longer accumulate tool lists in memory.

## Delivery

Follow the Delivery section of `plans/390-trace-and-span-ids-are-not-masked-as-cards.md`. It is the same for every plan in this set.
