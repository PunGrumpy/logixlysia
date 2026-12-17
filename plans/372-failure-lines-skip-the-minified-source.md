# Plan 372: A failed sink prints its error, not a kilobyte of minified code

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat e0fb5114..HEAD -- packages/logixlysia/src/utils/report.ts packages/logixlysia/src/adapters/shared.ts packages/logixlysia/src/output/file-sink.ts packages/logixlysia/src/output/rotation-manager.ts`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx
- **Planned at**: commit `e0fb5114`, 2026-12-17

## Why this matters

Without an `onError`, a failed transport, file write or rotation is reported with `console.error(label, error)`. Bun prints an error object with the source line it was thrown on. The published `dist` is minified onto a few very long lines, so each report starts with about 1 KB of minified code, and the message comes after it. Anyone reading `docker logs` sees code first. Measured on Bun 1.4.5 with the packed 6.19.0: the first line of the report is 1049 characters; `inspect(error)` from `node:util` prints `Error: [logixlysia] Axiom transport: request failed (ECONNREFUSED)` and the stack, with no code frame.

## Current state

Four places pass the error object to the console:

- `src/utils/report.ts:31` `console.error(`[logixlysia] ${label}:`, error)`
- `src/adapters/shared.ts:730` `console.error(`[logixlysia] ${name} transport failed:`, error)`
- `src/output/file-sink.ts:277` and `src/output/rotation-manager.ts:89`

`src/desertant.ts` already prints a string and stays as it is.

## Scope

**In scope**: those four files, at most one small helper beside `report.ts`, tests, a changeset. **Out of scope**: what `onError` receives (it keeps the error object), the rate limit, the labels, `sourcemap` and `minify` in `bunup.config.ts`.

## Steps

1. Write a test that runs the built or source reporter in a child process (`runScript`), makes a transport fail with no `onError`, and asserts that stderr has the label, the message and the stack, and no source excerpt (no line that matches `/^\s*\d+ \| /m`). Confirm it fails on the current source.
2. Pass `inspect(error)` from `node:util` at the four places, through one helper. `inspect` keeps `code`, `path`, `cause` and other own properties; assert one of them. The reporters must never throw, and `inspect` can on a hostile object, so fall back to a plain string.
3. Update the existing tests that assert `console.error` was called with the error object. Change only the expected argument.

## Done criteria

- [ ] The new test fails on `origin/main`'s source and passes on the branch
- [ ] `bun run build && cd packages/logixlysia && bun run test:node` passes
- [ ] `bun run check` exits 0 from the repository root
- [ ] `git status --short` and `git diff --stat origin/main` list no file outside the scope

## STOP conditions

- A test shows that `inspect` drops the message or the `cause`.
- A verification fails twice after a reasonable fix.

## Maintenance notes

Any new place that reports a failure should use the same helper.

## Git workflow

- Branch `improve/p21b-372-failure-lines-skip-the-minified-source` from `origin/main`. Conventional Commits subjects such as `fix(output): handle empty log paths`, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
- A change to `packages/logixlysia/src` needs `.changeset/<slug>.md` with the front matter line `'logixlysia': patch` and one or two plain sentences for the changelog.
