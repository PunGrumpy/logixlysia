# Plan 291: A request body that fails to parse is not copied into the error line

> **Drift check (run first)**: `git diff --stat 612274d..origin/main -- packages/logixlysia/src/utils/error.ts`. If `normalizeLoggedError` or its `withCause` changed, STOP and report.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: security
- **Branch**: `improve/p20a-291-parse-error-keeps-the-body-out`
- **Planned at**: commit `612274d`, 2026-12-15

## Why this matters

The plugin's stance is that request bodies routinely hold credentials, so a body is logged only with `logErrorPayload: true`. One path leaks it anyway. When a JSON body fails to parse, Elysia throws `ParseError` (`code: 'PARSE'`, `status: 400`, message `Bad Request`) with the runtime's `SyntaxError` as `cause`. Bun's and V8's `JSON.parse` messages quote part of the input. `normalizeLoggedError` drops the stack of a 4xx error but normalizes its `cause` in full, so with `preset: 'prod'` a POST of `{"user":"bob","password":hunter2secret}` logs `"cause":{"message":"JSON Parse error: Unexpected identifier \"hunter2secret\"","stack":"SyntaxError: …hunter2secret…"}` to console, file and every transport. `autoRedact` cannot catch it: the value has no recognisable shape and the key is `message`.

After this plan, a client error's `cause` (an error whose own `status` is below 500, as `ParseError` is) is logged as `{ name }` only, unless `logErrorPayload` is true, in which case today's full cause is kept.

## Current state (`packages/logixlysia/src/utils/error.ts`)

- `normalizeLoggedError(error, logErrorPayload, maskFailureMessages = false, depth = 0)` at line ~255. Its inner `withCause(safe, record)` normalizes `record.cause` recursively with the same flags and sets `safe.cause`.
- The `error instanceof Error` branch (~line 322) computes `isClientError = typeof status === 'number' && status < FIRST_SERVER_ERROR_STATUS` and omits `stack` for client errors, then returns `withCause(safe, error)`.
- Callers: `src/index.ts:653`, `src/logger/handle-http-error.ts:51`, `src/websocket/wrap-ws.ts:262`.

## Steps

1. Tests. Find the existing tests of `normalizeLoggedError` (`grep -rn normalizeLoggedError packages/logixlysia/__tests__`) and add next to them:
   - An `Error` with `status = 400` and `cause = new SyntaxError('Unexpected identifier "hunter2secret"')` normalizes with `logErrorPayload: false` to an error whose `cause` is `{ name: 'SyntaxError' }` and whose serialized JSON does not contain `hunter2secret`.
   - Same input with `logErrorPayload: true` keeps the cause's message.
   - A 500 error with a cause keeps the cause's message and stack (unchanged behaviour).
   - An end-to-end test through the plugin, following an existing `__tests__/plugin` test that captures lines with a transport: `POST` a malformed JSON body with `content-type: application/json` containing a marker string; assert the captured error record and the console/JSON line do not contain the marker. Use whatever runtime JSON error text appears; assert only on the marker's absence. Run them; the cause tests fail on main's source.
2. Fix in `withCause`: when the outer error is a client error and `logErrorPayload` is false, set `safe.cause = { name }` with the cause's name (`cause.name` for an `Error`, else omit `cause`). Pass the client-error fact into `withCause` rather than recomputing it. Keep `depth` handling as is.
3. Docs: in `apps/docs/content/configuration.mdx`, the `logErrorPayload` section, add one sentence: with it off, the cause of a 4xx error is logged by name only, because a body parse error's message quotes the body.
4. `bun run check`.

## Changeset

`.changeset/parse-error-keeps-the-body-out.md`, patch: "A request whose JSON body fails to parse no longer copies part of that body into the log. The parser's message quotes the text it choked on, and it reached the error line as the error's `cause`. The cause of a 4xx error is now logged by name only, unless `logErrorPayload` is on."

## Done criteria

- New tests red on main's `src/`, green on the branch; `bun run check` exits 0.
- Diff: `src/utils/error.ts`, its tests, one plugin-level test, `configuration.mdx`, the changeset.

## STOP conditions

- An existing test asserts a 4xx cause's message and the reason is a feature someone relies on (e.g. `HttpError(4xx, …, { cause })` documented as logging the cause message). Report which test and doc.

## Out of scope

Validation errors (already summarised); 5xx causes.

## Delivery (same for every plan in this set)

- Work in your own git worktree. Run `bun install` first; a fresh worktree has no `node_modules`.
- Branch from `origin/main` as `improve/p20a-<nnn>-<slug>` (the plan names it).
- Atomic Conventional Commits that read like a person wrote them, e.g. `test(redact): …` then `fix(redact): …`, or one `fix(...)` commit when the test and fix belong together. **No AI attribution of any kind**: no `Co-Authored-By` trailer, no "Generated with" line.
- Do not mention the reference logging library this repo is compared with in code, comments, commits or the changeset.
- Every diff that touches `packages/logixlysia/` adds `.changeset/<slug>.md`:
  ```
  ---
  'logixlysia': patch
  ---

  <one paragraph, plain English, what a user sees change>
  ```
- Prove the new test fails on `main`'s source: stash or revert only the `src/` change, run the test, see it fail, restore.
- Gate: from the repo root `bun run check` must exit 0 (lint, changeset check, lockfile check, typecheck, build, tests). Never disable a lint rule or edit lint config; change the code until lint passes. Comment only a non-obvious why.
- Do not edit anything under `plans/`. Do not push and do not open a PR; the reviewer does that.
- Report format:
  ```
  STATUS: COMPLETE | STOPPED
  STEPS: per step, done/skipped + command result
  STOPPED BECAUSE: (only if STOPPED)
  FILES CHANGED: list
  RED/GREEN: the test command and its result on main's src and on the branch
  NOTES: deviations, surprises, judgment calls
  ```
