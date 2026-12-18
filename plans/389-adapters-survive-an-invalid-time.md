# Plan 389: An entry with an invalid time does not fail the batch it shares

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/adapters/shared.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22-389-adapters-survive-an-invalid-time`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

Every built-in adapter keeps the `time` a caller passes to `transport.log(level, message, meta, { time })` and formats it when the batch is encoded: `toISOString()` for Datadog, Axiom, Better Stack, ClickHouse and PostHog, `BigInt(date.getTime())` for OTLP and Loki. An Invalid Date makes either call throw, and a throw while encoding fails the whole batch. Measured with OTLP and Datadog: three entries, the middle one with `new Date(NaN)`, gave zero requests and `dropped: 3`, with the opaque errors "Not an integer" and "Invalid Date". The plugin always passes a valid Date, but `Transport.log` is a public interface and `createHttpTransport` is exported for custom adapters, so one bad value from a wrapper loses up to 500 good entries.

## Current state

`packages/logixlysia/src/adapters/shared.ts`, at the end of `createAdapterTransport`:

```ts
    log: (level, message, meta, details) =>
      queue.push({
        level,
        message,
        meta: snapshotMeta(meta ?? {}),
        timestamp: details?.time ?? new Date()
      }),
```

and

```ts
export const toUnixNanos = (date: Date): string =>
  String(BigInt(date.getTime()) * NANOS_PER_MILLI)
```

Tests for this file: `packages/logixlysia/__tests__/adapters/shared.test.ts`, with helpers in `packages/logixlysia/__tests__/adapters/helpers.ts`.

## Scope

In: `packages/logixlysia/src/adapters/shared.ts`, a new test file `packages/logixlysia/__tests__/adapters/invalid-time.test.ts`, a changeset. Out: each vendor file, retry and backoff code, `output/index.ts`.

## Steps

1. Test first (red on the old source), using `createHttpTransport` or one real adapter with a stubbed `fetch` as `shared.test.ts` does: three entries, the middle one logged with `{ time: new Date(Number.NaN) }`; after `flush()` one request was sent, it holds all three entries, nothing was dropped, and the middle entry's timestamp is a valid time close to now. Repeat with `time` set to a value that is not a Date at all (cast in the test), since JavaScript callers can pass anything.
2. In the `log` shown above, use `details.time` only when it is a `Date` with a finite `getTime()`; otherwise use `new Date()`. Put the check in one small named function.
3. `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts __tests__/adapters/invalid-time.test.ts` passes.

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
