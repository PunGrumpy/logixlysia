# Plan 382: A Datadog error record carries `error.kind`, so Error Tracking takes errors that have no stack

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/datadog.ts apps/docs/content/adapters/datadog.mdx`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22-382-datadog-errors-carry-error-kind`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

Datadog's Error Tracking for logs takes a log with status `error` only when it has an `error.kind` or an `error.stack` attribute (https://docs.datadoghq.com/logs/error_tracking/backend/). The Datadog adapter sends `error: { name, message, stack?, status? }` and never `kind`. An error with no stack is therefore invisible to Error Tracking: `throw status(500, 'Order failed')` in a handler, or a thrown value that is not an `Error`. Errors that do have a stack appear without a type, which gives poorer issue titles and grouping. Measured with a stubbed `fetch`: `status(500, …)` was sent as `{"status":"error","error":{"message":"…","name":"StatusResponse","status":500}}`.

## Current state

`packages/logixlysia/src/datadog.ts`, inside `createDatadogTransport`:

```ts
  const toEvent = (entry: LogEntry): Record<string, unknown> => {
    const event: Record<string, unknown> = {
      ...entry.meta,
      ddsource: source,
      message: defaultBody(entry),
      service: configuredService ?? recordService(entry) ?? DEFAULT_SOURCE,
      status: entry.level.toLowerCase(),
      timestamp: entry.timestamp.toISOString()
    }
```

`entry.meta.error`, when present, is a plain object built by `packages/logixlysia/src/utils/error.ts` with a string `name` (for example `'StatusResponse'`, or the error's class name). A 4xx response is logged at a level below ERROR and its stack is dropped, so client errors already stay out of Error Tracking; keep that.

The file trims a record that is too large (`fitToLimit` and the code around it). `kind` is short; do not change the trimming.

## Scope

In: `packages/logixlysia/src/datadog.ts`, a new test file `packages/logixlysia/__tests__/adapters/datadog-error-kind.test.ts`, `apps/docs/content/adapters/datadog.mdx`, a changeset. Out: git tags (`git.commit.sha`), `renderTags`, `utils/error.ts`, other adapters.

## Steps

1. Test first, modelled on `__tests__/adapters/datadog.test.ts`: (a) an ERROR entry whose `meta.error` is `{ message: 'Order failed', name: 'StatusResponse', status: 500 }` is sent with `error.kind === 'StatusResponse'` and the other `error` fields unchanged; (b) an ERROR entry with a `TypeError`-shaped `meta.error` keeps its `stack` and gains `kind: 'TypeError'`; (c) a WARNING entry with `meta.error` gains no `kind`; (d) an entry whose `meta.error` already has a `kind` keeps the caller's value; (e) an entry whose `meta.error` is a string or has no string `name` is sent as before. Red on the old source for (a) and (b).
2. In `toEvent`, when `entry.level === 'ERROR'` and `entry.meta.error` is a plain object with a non-empty string `name` and no `kind`, set `event.error = { ...error, kind: name }`. Never mutate `entry.meta`: the entry may be encoded again after a 413 split.
3. In `datadog.mdx`, add a short paragraph: error records carry `error.kind`, `error.message` and, for a 5xx with a stack, `error.stack`, which is what Datadog Error Tracking reads; 4xx responses are logged below `error` and do not open issues. Match the page's tone.
4. In the changeset, say that errors without a stack now appear in Error Tracking, so a team with monitors on it may see new issues.
5. `cd packages/logixlysia && bun test __tests__/adapters/datadog.test.ts __tests__/adapters/datadog-error-kind.test.ts` passes.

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
