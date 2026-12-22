# Plan 441: a Sentry frame on Node has no `async` in its file name

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/sentry.ts`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW (one regrouping of affected issues) · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p24-441-sentry-frames-drop-async-on-node`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

On Node an unnamed async frame is printed as `at async file:///app/server.mjs:6:40`. The frame pattern takes `async ` off only when a function name in parentheses follows, so Sentry gets `"filename": "async file:///app/server.mjs"`, a path that no source map or source link matches. Bun prints `at async <anonymous> (…)` and is not affected. Sentry's own parser takes the word off in both forms.

## Current state

`packages/logixlysia/src/sentry.ts` (~line 27):

```ts
const STACK_FRAME =
  /^\s*at (?:(?:async )?(?<name>.+?) \()?(?<file>.+?):(?<line>\d+):(?<column>\d+)\)?$/u
```

## Scope

In: `packages/logixlysia/src/sentry.ts` (the pattern), the Sentry issue tests under `packages/logixlysia/__tests__/adapters/`, a changeset.

Out: the frame limits, `in_app`.

## Steps

1. Move the optional `async ` in front of both forms. Tests: a V8 stack with a named async frame, an unnamed one, a sync one, a function called `async`, and a path that holds a space and a parenthesis.
2. The comment above the pattern says a line that does not match costs quadratic time and is capped at 1024 characters. Show that the new pattern is not slower on such a line.

## Changeset

Patch.

## STOP conditions specific to this plan

- None beyond the general ones.

## Maintenance notes

Bun and V8 differ here, so keep one stack of each in the tests.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
