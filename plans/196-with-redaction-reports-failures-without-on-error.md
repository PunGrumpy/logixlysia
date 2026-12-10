# Plan 196: `withRedaction` reports a failure on stderr when it has no `onError`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/desertant.ts packages/logixlysia/__tests__/adapters/desertant.test.ts apps/docs/content/integrations/desertant.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

`withRedaction` (the `logixlysia/desertant` entry) wraps a transport and redacts each record with a model before it is delivered. When the wrapper has no `onError` option, every failure it sees is thrown away: a model that cannot load, a model call that rejects, and a rejected `log()` promise from the wrapped transport. With the default `onFailure: 'drop'` a model that fails to load drops every record and nothing appears on stderr, in `config.onError`, or anywhere else. Every other sink in this library falls back to a rate-limited stderr line when no hook is set, and `apps/docs/content/adapters/overview.mdx` promises that. After this plan the wrapper does the same.

## Current state

`packages/logixlysia/src/desertant.ts` holds the wrapper. It imports only types from `./adapters/shared` (line 1), which keeps adapter runtime code out of this entry point. Keep it that way.

`packages/logixlysia/src/desertant.ts:403-412`:

```ts
const report = (error: unknown): void => {
  if (onError === undefined) {
    return
  }
  try {
    onError(error)
  } catch {
    // A reporting hook that throws must not take the log pipeline with it.
  }
}
```

`report` is called from three places in the same function: `track` (a rejected delivery promise, line 434), and twice in `log` (a redaction failure at line 515, a delivery that throws at line 523).

The pattern to copy is the adapters' reporter, `packages/logixlysia/src/adapters/shared.ts:545-569`. With no hook it prints at most one line per `REPORT_INTERVAL_MS`:

```ts
const now = Date.now()
if (now - lastReportedAt < REPORT_INTERVAL_MS) {
  return false
}
lastReportedAt = now
console.error(`[logixlysia] ${name} transport failed:`, error)
return true
```

`REPORT_INTERVAL_MS` there is 5000 and is not exported.

A probe on `bada614` with a redactor loader that rejects, no hooks, and three records gave: zero stderr lines, zero `onDropped` calls, three records lost.

Tests for the wrapper are in `packages/logixlysia/__tests__/adapters/desertant.test.ts`. `packages/logixlysia/__tests__/_helpers/console.ts` exports `spyConsole` for capturing console output; read how other tests in `__tests__/adapters/` use it.

## Commands you will need

Run from the repository root unless a row says otherwise. This machine has two cores, so run one test file while you iterate and the full check once at the end.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/<path>` | all pass |
| Fix formatting | `bun run format` | exit 0 |
| Lint and changeset check | `bun run lint` | exit 0 |
| Everything (lint, typecheck, build, all tests) | `bun run check` | exit 0, `0 fail` |

`bun run lint` runs oxlint and oxfmt through ultracite. Never disable a rule and never edit a lint or format config. Change the code until it passes.

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/desertant.ts`
- `packages/logixlysia/__tests__/adapters/desertant.test.ts`
- `apps/docs/content/integrations/desertant.mdx`
- `.changeset/with-redaction-reports-failures.md` (create)

**Out of scope** (do NOT touch):

- `packages/logixlysia/src/adapters/shared.ts`. Do not export its reporter and do not import runtime code from it into `desertant.ts`.
- The `onFailure`, `onDropped`, queue and close behaviour of the wrapper.
- A timeout for model calls. That is a separate, deferred finding.

## Git workflow

- You are already on branch `fix/with-redaction-reports-failures` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/with-redaction-reports-failures.md` with exactly this shape, the bump being `patch`:

  ```md
  ---
  'logixlysia': patch
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing tests

In `desertant.test.ts`, following the file's existing way of building a wrapper with a stub redactor, add:

1. A redactor loader that rejects, no `onError`, three records logged, then `await` the wrapper's `flush()`. Assert `console.error` was called exactly once, and that its first argument is a string that starts with `[logixlysia]`.
2. A working stub redactor and a wrapped transport whose `log()` returns a rejected promise, no `onError`, one record, then `flush()`. Assert `console.error` was called once and that the rejection's error is among the arguments.
3. The same failing loader with an `onError` hook. Assert the hook received the error and `console.error` was not called.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/desertant.test.ts` → tests 1 and 2 fail, test 3 passes.

### Step 2: Fall back to stderr

In `withRedaction`, change `report` so that with no `onError` it writes `console.error('[logixlysia] redaction transport failed:', error)` at most once per 5000 ms, using a `lastReportedAt` variable scoped to this wrapper instance and a module constant `REPORT_INTERVAL_MS = 5000` declared next to the other constants at the top of the file. With an `onError` the behaviour is unchanged.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/desertant.test.ts` → all pass.

### Step 3: Say so in the docs

In `apps/docs/content/integrations/desertant.mdx`, find the `onError` row of the options table (`grep -n onError apps/docs/content/integrations/desertant.mdx`) and add that without the hook a failure is written to stderr, at most one line every five seconds. Keep the table's existing style.

**Verify**: `grep -n "stderr" apps/docs/content/integrations/desertant.mdx` → at least one match in the `onError` row.

### Step 4: Changeset and full check

Create the changeset. Then run the full check.

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- Three new tests in `packages/logixlysia/__tests__/adapters/desertant.test.ts`, listed in Step 1. Model them on the existing tests in that file.
- Each test must restore the console spy so later tests see the real console.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The three new tests exist and pass; tests 1 and 2 failed before Step 2
- [ ] `grep -c "console.error" packages/logixlysia/src/desertant.ts` prints `1`
- [ ] `grep -n "from './adapters/shared'" packages/logixlysia/src/desertant.ts` shows only the `import type` line
- [ ] `git status --short` and `git diff --stat origin/main` list only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- A test can only pass by waiting five real seconds. The rate limit must be testable by counting calls within one interval.

## Maintenance notes

- Three places now hold the same "hook, else one stderr line per five seconds" logic: `adapters/shared.ts`, `utils/report.ts` and this file. Merging them is a known deferred cleanup; it needs the adapter entry points to stay free of each other's code.
- A reviewer should check that a wrapper with `onError` prints nothing, and that the stderr line cannot carry a record's unredacted text: the error objects come from the model or the wrapped transport, not from the record.
