# Plan 363: The WebSocket result tests wait for the replies they expect

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/__tests__/websocket/wrap-ws-results.test.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: tests · **Depends on**: none
- **Branch**: `improve/p22-363-ws-test-waits-for-its-replies`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

`a wrapped hook that returns a string replies` failed once in a full local run with no reply received, and passed alone and on the rerun. The test file sends a message, sleeps a fixed 100 ms, then closes the socket and reads what arrived. A reply that takes longer than 100 ms on a loaded machine is lost and the test sees `[]`. It is the first test of its file, so it meets a server and handlers that are not warm yet. A test that fails now and then on `main` skips the release job.

## Current state

`packages/logixlysia/__tests__/websocket/wrap-ws-results.test.ts`: `REPLY_WINDOW_MS = 100` near the top; a helper `exchange()` that sends, waits `REPLY_WINDOW_MS`, closes and returns the messages; `waitFor` is already imported in the file. Read the helper it comes from to learn its signature and timeout.

## Scope

In: `packages/logixlysia/__tests__/websocket/wrap-ws-results.test.ts` only. Out: every file under `src/`, the shared test helpers. No changeset: nothing shipped changes.

## Steps

1. Give `exchange` the number of replies the caller expects. When that number is above zero, wait with `waitFor` until that many messages have arrived (with its normal timeout), then close. When it is zero, the test asserts that nothing is sent, and only then is the fixed window right; keep it for that case.
2. Update each call to pass its expected count. Do not change any assertion.
3. Prove the old version could fail: with the old file, add a temporary delay above 100 ms to the reply path in the test's own server setup (not in `src/`), see the first test fail, apply the change, see it pass with the same delay, then remove the delay. Report what you saw.
4. `cd packages/logixlysia && bun test __tests__/websocket` passes; run the file twenty times in a loop and report how many runs passed.

## Changeset

None: nothing the package ships changes.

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
