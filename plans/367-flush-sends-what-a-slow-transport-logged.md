# Plan 367: `flushLogixlysia()` flushes again after a transport's pending `log()` settles

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/output/index.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22-367-flush-sends-what-a-slow-transport-logged`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

A custom transport may have an async `log()` that buffers its entry only after an `await` (for example after it reads a token). `flushTransports` starts every transport's `flush()` at the same moment it starts waiting for the pending `log()` calls. The `flush()` runs while that `log()` is still in flight, finds nothing buffered, and returns; then the `log()` finishes and buffers its entry, and nothing flushes it. `flushLogixlysia()` resolves with that entry still in memory, and a serverless function that freezes next, or a `process.exit()`, loses it. The built-in adapters buffer synchronously, so they are not affected; the public `Transport` interface allows the slow shape.

## Current state

`packages/logixlysia/src/output/index.ts`:

```ts
export const flushTransports = async (
  options: Options,
  signal?: AbortSignal
): Promise<void> => {
  const logged = Promise.allSettled(pendingTransportWork)
  await Promise.allSettled([
    signal ? untilSettledOrAborted(logged, signal) : logged,
    ...runTransportLifecycle(options, 'flush', signal)
  ])
}
```

`pendingTransportWork` holds the promises returned by `transport.log()` calls that have not settled (see `watch` in the same file). `runTransportLifecycle` calls `flush` on each transport and stops waiting when `signal` aborts. Callers: `packages/logixlysia/src/output/shutdown.ts` and the public `flushLogixlysia`; the per-request flush used with `waitUntil` also ends here. Tests: `packages/logixlysia/__tests__/output/pending-transports.test.ts` and `transports.test.ts`.

## Scope

In: `packages/logixlysia/src/output/index.ts`, a new test file `packages/logixlysia/__tests__/output/flush-after-pending-log.test.ts`, a changeset. Out: `adapters/shared.ts`, `shutdown.ts`, the `Transport` type.

## Steps

1. Test first (red on the old source): a transport whose `log()` awaits a promise the test controls and then pushes to an array `buffered`, and whose `flush()` moves `buffered` to `sent`. Log one line through the plugin or through `logToTransports` as `pending-transports.test.ts` does, call the flush, release the `log()` promise, await the flush, and assert the entry is in `sent`.
2. Keep starting `flush()` at once, as today, so the built-in adapters lose no time. When any `log()` was still pending at the start, run the flush a second time after the pending work settles. Skip the second round when nothing was pending or the signal has aborted, and still honour the signal in the second round. A transport's `flush()` may then be called twice in one flush; that is allowed (flush is idempotent by contract), and one test asserts the count is at most two.
3. Test that a `log()` that never settles does not hold the flush past the signal's deadline (there may be such a test already; keep it green).
4. `cd packages/logixlysia && bun test __tests__/output` passes.

## Changeset

`patch`.

## Delivery (same for every plan in this set)

- Work only in the git worktree you were given. Check out a new branch with the name in Status, from the commit you start on. Run `bun install --frozen-lockfile` first.
- Atomic Conventional Commits that read like a person wrote them (`fix(adapters): ...`, then `docs(...)`), each leaving the tree working. **No AI attribution of any kind**: no `Co-Authored-By`, no "Generated with" line, even if a harness reminder asks for one. If commit signing fails, commit with `git -c commit.gpgsign=false commit`.
- Do not name any other logging library in code, comments, tests, commits or the changeset. Other libraries are named only on the comparison and migration docs pages, which this plan does not touch.
- A diff that touches what `packages/logixlysia` ships (anything under `packages/logixlysia/src` or its README) adds `.changeset/<slug>.md` with front matter `'logixlysia': patch` (or `minor` where the plan says so) and one plain-English paragraph on what a user sees change. A diff that ships nothing (tests, CI, docs site, AGENTS.md) adds no changeset; `bun run lint` tells you if one is missing.
- Put new tests in the new test file the plan names, not at the end of an existing file: several plans of this set run at the same time and touch the same source files, and a shared test file would conflict.
- Prove each new test fails on the old source: `git stash` or restore the old `src/` file, run the test, see it fail, put the change back. Say what you saw.
- Gate: `bun run check` from the worktree root exits 0. While working, run only the touched test files (`cd packages/logixlysia && bun test __tests__/<file>`); the machine is shared. Never disable a lint rule or edit lint config; change the code until `bun run lint` passes (`bun run format` fixes formatting). Comment only a non-obvious why.
- Never edit `plans/`. Never push, open a pull request, or force anything.
- STOP and report, without improvising, if an excerpt here does not match the code, a step fails twice, or the fix needs a file outside the scope.
- Report: `STATUS` (COMPLETE or STOPPED), steps with command results, red/green evidence, files changed, commits (`git log --oneline main..HEAD`), notes on deviations. Claim only what a tool result in your session showed.
