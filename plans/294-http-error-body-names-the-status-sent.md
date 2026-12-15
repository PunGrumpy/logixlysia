# Plan 294: An `HttpError` with a body-less status says 500 in the body it sends as 500

> **Drift check (run first)**: `git diff --stat 612274d..origin/main -- packages/logixlysia/src/errors.ts`. Any change to the `HttpError` constructor or `toJSON` is a STOP condition.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: bug
- **Branch**: `improve/p20a-294-http-error-null-body-status`
- **Planned at**: commit `612274d`, 2026-12-15

## Why this matters

204, 205 and 304 responses cannot carry a body. `HttpError` with one of those statuses and a client field (`code`, `why`, `fix`, `link`) builds its response as `Response.json(this.toJSON(), { status: 500 })` (`src/errors.ts:~136-141`), but `toJSON()` (`:~151`) writes `status: this.status`. So `throw new HttpError(304, 'x', { code: 'NM' })` sends a 500 whose body says `"status":304`. A client that reads the body with the exported `isHttpErrorPayload` gets the wrong status.

After this plan, the body that `toResponse` sends names the status it is sent with (500). `toJSON()` and `error.status` stay as constructed, so the log keeps the status the app asked for. Check what status the access line logs for such a throw (write a test that prints it) and leave it as it is; only the response body changes.

## Steps

1. Test in `__tests__/errors/http-error.test.ts`, next to `'accepts the body toResponse sends'`: for each of 204, 205, 304 with `{ code: 'X' }`, `toResponse()` has status 500 and its JSON body has `status: 500` and passes `isHttpErrorPayload`. Red on main.
2. In the `toResponse` value, compute the sent status once and use it for both the `Response` status and the body's `status` (`{ ...this.toJSON(), status: sent }`).
3. Docs: if `apps/docs` describes what an `HttpError` with 204/205/304 sends (`grep -rn "304\|null body\|204" apps/docs/content`), make it say the body names 500.
4. `bun run check`.

## Changeset

`.changeset/http-error-null-body-status.md`, patch: "An `HttpError` with status 204, 205 or 304 and a `code`, `why`, `fix` or `link` is sent as a 500, because those statuses cannot carry a body. Its JSON body now says `\"status\": 500` too, instead of the status the error was built with."

## Done criteria

Red/green shown; `bun run check` exits 0; diff limited to `src/errors.ts`, its test, any docs line, changeset.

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
