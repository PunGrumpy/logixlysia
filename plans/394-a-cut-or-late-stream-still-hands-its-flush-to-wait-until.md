# Plan 394: A stream the client cuts, or that logs after its access line, still hands its flush to `waitUntil`

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/index.ts packages/logixlysia/src/helpers/platform-wait-until.ts packages/logixlysia/src/ai.ts`. A mismatch with the excerpts below is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: M · **Risk**: MED (the request path in `index.ts`) · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22b-394-a-cut-or-late-stream-still-hands-its-flush-to-wait-until`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

On a serverless platform the adapters' batches must be flushed inside `waitUntil`, or they are lost when the function freezes. 6.20.0 finds Vercel's `waitUntil` by itself. Two cases still miss it:

1. **A stream the client cuts.** The plugin looks the platform function up when it writes the line. For an aborted SSE or generator response that happens in a `request.signal` listener or a stream `cancel`, outside the request's async context, where Vercel's context getter returns nothing. Simulated at `ccd2e16` with a holder whose `get` reads an `AsyncLocalStorage` and `app.fetch` wrapped in `als.run`: normal responses get `waitUntil`; an aborted SSE response and an aborted generator write their line and never call it.
2. **A line written after the access line.** The hand-off runs once per request. A text stream from the AI SDK writes `ai call finished` after it (documented in `integrations/ai.mdx`), and any `useLogger()` line written from inside a stream body does the same. Measured with the Axiom adapter and a stubbed `fetch`: after every promise given to `waitUntil` had settled, the late line was not sent; it left 2 s later on the interval timer.

## Current state

`packages/logixlysia/src/index.ts:618-631`:

```ts
const handOffFlush = (): void => {
  const waitUntil = options.config?.waitUntil ?? platformWaitUntil()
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

Called at `:918` (end of `finishRequest`) and `:1049` (jobs). `interface RequestRecord` is at `:214`. `openRequestScope` (`:762`) runs inside the request's async context; `wrapFetch` (`:1179`) wraps the whole fetch. The request-scoped logger gets its `LINE_SETTLED` property at `:746`; `src/ai.ts:262-266` reads it to decide whether to write the late line. `src/helpers/platform-wait-until.ts` reads `globalThis[Symbol.for('@vercel/request-context')].get().waitUntil` on every call.

Tests: `packages/logixlysia/__tests__/plugin/wait-until.test.ts`. Its Vercel stub (`:221-231`) is `get: () => context`, a global, so it cannot see case 1.

## Scope

In: `src/index.ts`, `src/helpers/platform-wait-until.ts` if needed, `__tests__/plugin/wait-until.test.ts`, the docs page that describes `waitUntil` (`grep -rn "waitUntil" apps/docs/content`), a changeset. Out: the adapters, `flushAll`, `src/ai.ts` unless a one-line change there is the smallest fix, anything about `Retry-After` holds.

## Steps

1. Tests first, red on `main`'s source.
   - Case 1: change the Vercel stub so `get` reads an `AsyncLocalStorage` and run `app.handle` or `app.fetch` inside `als.run(context, ...)`. Abort an SSE response and a generator response mid-body; assert `waitUntil` received a promise. Keep one test with the old global stub.
   - Case 2: with `config.waitUntil` collecting promises and a memory or stubbed-fetch transport, a route returns a text stream that calls `useLogger().info('late line')` after its first chunk has been read and the access line is out. Await all collected promises; assert the late line was flushed by then.
2. Case 1: resolve `options.config?.waitUntil ?? platformWaitUntil()` once, while still in the request's context (in `openRequestScope` or `wrapFetch`), keep it on the `RequestRecord`, and have the hand-off use the stored function. Jobs keep working: check how `:1049` gets its record.
3. Case 2: when the request-scoped logger writes after the line is settled, hand the flush off again with the stored function. At most one extra hand-off per tick, however many lines are written in it. A request with no late line makes exactly the calls it makes today.
4. Docs: one or two sentences. State plainly that this was checked against a stub of Vercel's request context and not on a deployment.

## Changeset (patch)

Say what a user on Vercel or with `config.waitUntil` sees: lines from a cut stream and lines written after the access line are flushed before the function can freeze.

## Another session's change in the same file

A second session is working on `src/index.ts` at the same time: its branch `fix/reused-request-logging` changes the `if (existing)` lookup near `:576` so a reused `Request` gets a fresh record. If that has merged when you start, your branch from `origin/main` already holds it; read it first, and make sure the `waitUntil` you store belongs to the current dispatch's record and not to an earlier one.

## STOP conditions specific to this plan

- Bun 1.3.14 and 1.4.x disagree about when an aborted stream's line is written (plan 370 found that 1.3 writes no access line for a stream cut by `app.stop`). Do not assert a line count that depends on it; assert the hand-off for a line that was written.
- The fix needs the request's async context in a place that has none and no record to read. Report what you found.

## Delivery

Follow the Delivery section of `plans/390-trace-and-span-ids-are-not-masked-as-cards.md`. It is the same for every plan in this set.
