# Plan 436: a logged 4xx error does not open a Datadog issue

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/datadog.ts apps/docs/content/adapters/datadog.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p24-436-a-logged-client-error-opens-no-datadog-issue`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

Datadog Error Tracking opens an issue for an error log that has `error.kind` or `error.stack`. The adapter adds `error.kind` to every `ERROR` record with an `error`. A thrown 4xx is logged below `ERROR`, but `log.error(new HttpError(404, 'no user'))` in a handler is not, so an expected 404 opens an issue. The Sentry adapter already leaves the same record out of Issues. The Datadog page says that 4xx responses do not open issues.

## Current state

`packages/logixlysia/src/datadog.ts` (~line 447):

```ts
    // Error Tracking skips an error log with neither error.kind nor error.stack.
    if (
      entry.level === 'ERROR' &&
      isPlainObject(error) &&
      error.kind === undefined
    ) {
```

`packages/logixlysia/src/sentry.ts` `opensIssue` (~line 144) reads a numeric `meta.status` first, then `error.status`, and opens an issue for 500 and up or no numeric status.

## Scope

In: `packages/logixlysia/src/datadog.ts`, the Datadog test file under `packages/logixlysia/__tests__/adapters/`, the `error.kind` bullet in `apps/docs/content/adapters/datadog.mdx`, a changeset. `src/sentry.ts` and `src/adapters/shared.ts` only if one shared helper replaces both checks.

Out: the log level, `error.stack`, a `kind` the caller set.

## Steps

1. Add no `error.kind` when the status is 400 to 499, read the way `opensIssue` reads it. A 3xx or a status of 500 and up, or none, behaves as today.
2. Share the status read with `opensIssue` if that makes both shorter; do not change what Sentry does.
3. Tests: logged 404, logged 404 with an access line status of 500, logged 503, no status, a caller's own `kind` on a 404.
4. Docs: the bullet covers logged 4xx errors too, and says that a `kind` or a `stack` you set still opens one.

## Changeset

Patch.

## STOP conditions specific to this plan

- A logged 4xx error carries `error.stack` at the planned commit: then dropping `kind` is not enough. Report it.

## Maintenance notes

Sentry and Datadog should keep one definition of a client error.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
