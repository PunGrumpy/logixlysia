# Plan 341: The contributing guide says what CI runs beyond bun run check, and how to run it

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- .github/CONTRIBUTING.md apps/docs/content/contributing.mdx packages/logixlysia/package.json`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: 332
- **Category**: docs / dx
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

`.github/CONTRIBUTING.md:59` says "CI runs the same commands" and line 101 "Run every check CI runs". CI also runs the suite on Elysia `next` and `rc`, serves requests on Node 22, records the playground and runs CodeQL. A contributor who passes locally and fails there is not told which command to run.

## Current state

- `.github/workflows/validate.yml:85-165` (Elysia legs: `bun add --dev "elysia@$VERSION" "exact-mirror@^1.2.7"` in `packages/logixlysia`, build, `bun run test`; `rc` on Bun 1.4.5), `:185` `node packages/logixlysia/scripts/node-smoke.mjs` after a build.
- Plan 332 edits other lines of `CONTRIBUTING.md` and makes `scripts` changes exempt from the changeset check.

## Scope

**In scope**: the two contributing pages and a `test:node` script in `packages/logixlysia/package.json`. **Out of scope**: workflows, which keep calling the file directly.

## Steps

1. Add `"test:node": "node scripts/node-smoke.mjs"`. Confirm it passes after a build.
2. Correct both sentences: `bun run check` runs the lint, typecheck, build and test jobs; list what CI adds and the command for each, including how to undo the temporary Elysia install. Make the same correction in `contributing.mdx` if it makes the claim.

**Verify**: run each command you document, in a throwaway clone. `bun run check` exits 0.

## STOP conditions

- None beyond a failing command.

## Git workflow

- Branch `improve/p20c-341-contributing-says-what-ci-adds` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
