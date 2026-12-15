# Plan 339: Turbo reruns the docs tests when the package source they import changes

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- turbo.json`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests / ci
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

`apps/docs/scripts/hero-format.test.ts` imports the package's own `levelForStatus` and `formatDuration`, so the home page cannot drift from them. Turbo does not know that: changing those rules leaves the `docs#test` hash unchanged, and CI replays an old pass. The release workflow's `verify` job has no turbo cache, so the test fails there, after the merge, and blocks the release.

## Current state

`turbo.json`:

```json
"docs#test": {
  "dependsOn": [],
  "inputs": ["$TURBO_DEFAULT$", "$TURBO_ROOT$/scripts/**"]
}
```

`docs#typecheck` already lists `$TURBO_ROOT$/packages/logixlysia/src/**`. Probed: `>= 500` changed to `>= 501` in `src/helpers/status.ts` keeps the hash, while the test fails when run directly.

## Scope

**In scope**: `turbo.json`. **Out of scope**: workflows, the tests.

## Steps

1. Add `$TURBO_ROOT$/packages/logixlysia/src/**` to the `docs#test` inputs. Check what else the tests under `apps/docs/scripts` and `scripts/` read outside their inputs (workspace `package.json`, `bun.lock`) and add only what one really reads.

**Verify**: `bunx turbo run test --filter docs --dry=json` before and after the probe edit gives different hashes; with the edit `bunx turbo run test --filter docs` fails; restore the edit. `bun run check` exits 0.

## STOP conditions

- The wider input makes `docs#test` miss its cache for changes under `__tests__/`.

## Git workflow

- Branch `improve/p20c-339-docs-test-sees-package-source` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
