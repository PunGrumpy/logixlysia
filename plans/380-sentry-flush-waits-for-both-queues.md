# Plan 380: The Sentry transport with `issues: true` waits for both of its queues

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/sentry.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22-380-sentry-flush-waits-for-both-queues`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

With `issues: true` the Sentry transport runs two queues, one for logs and one for issue events. `flush()`, `close()` and `log()` join them with `Promise.all`, which rejects as soon as one queue rejects. When an event send fails (a 400, a 413, retries used up) `flush()` settles while the logs batch is still on the wire. On a serverless platform the function can then freeze, and `flushLogixlysia()` followed by `process.exit()` ends the process, so those logs are lost. Measured with a stubbed `fetch`: the event answered 400 at 3 ms, `flush()` rejected at 4 ms, the logs request answered 200 at 304 ms.

## Current state

`packages/logixlysia/src/sentry.ts`:

```ts
const waitAll = async (work: (Promise<void> | void)[]): Promise<void> => {
  await Promise.all(work)
}
```

It is used three times at the end of `createSentryTransport`, in the object returned when `options.issues` is set: `close`, `flush` (each over `logs` and `issues`) and `log` (`waitAll([logged, issues.log(...)])`). The plugin awaits these in `packages/logixlysia/src/output/index.ts` (`callTransport`, `flushTransports`) and treats a rejection as "done".

Existing tests: `packages/logixlysia/__tests__/adapters/sentry.test.ts` (the `issues` tests only use backends that succeed). Test helpers: `packages/logixlysia/__tests__/adapters/helpers.ts`.

## Scope

In: `packages/logixlysia/src/sentry.ts`, a new test file `packages/logixlysia/__tests__/adapters/sentry-issues-settle.test.ts`, a changeset. Out: `adapters/shared.ts`, `output/index.ts`, every other adapter.

## Steps

1. Write the test first, modelled on the `issues` tests in `sentry.test.ts`: stub `fetch` so an envelope whose item header has `"type":"event"` answers 400 at once and a `"type":"log"` envelope answers 200 after about 50 ms (use a promise you resolve yourself rather than a long sleep where you can). Log one ERROR record with `meta.error` and `status: 500`, call `flush()`, and assert that when `flush()` settles the logs request has already been answered. Add the same assertion for `close()` and for the promise `log()` returns. Red on the old source.
2. Make `waitAll` wait for every piece of work (`Promise.allSettled`), then rethrow the first rejection so the caller still learns of the failure exactly as before. Keep the function's signature.
3. Assert in a test that the rejection still reaches the caller (the promise from `flush()` rejects, or `onError` is called, whichever the old code did; keep that behaviour).
4. `cd packages/logixlysia && bun test __tests__/adapters/sentry.test.ts __tests__/adapters/sentry-issues-settle.test.ts` passes.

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
