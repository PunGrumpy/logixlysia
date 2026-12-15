# Plan 332: The changeset check covers every input of the published package, and has tests

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- scripts/check-changeset.ts .github/CONTRIBUTING.md`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx / tests
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

`scripts/check-changeset.ts` runs in `bun run lint` and is the only thing that stops a change from merging without a release note, and so without a release. It watches `packages/logixlysia/src/` only. A bump of `pino`, a wider `elysia` peer range, an `exports` fix or a build-config change merges green and reaches nobody until some unrelated `src/` change ships. The script has no test, while the two scripts beside it do.

## Current state

- `scripts/check-changeset.ts:4` `const SHIPPED_SOURCE = 'packages/logixlysia/src/'`; line 53 `changed.filter(file => file.startsWith(SHIPPED_SOURCE))`.
- Exemplar for tests: `scripts/should-publish.test.ts` (temp git repo, isolated `GIT_ENV`, `Bun.spawn` of the script). `bun test` for `scripts/` already runs through the docs workspace's `test` task (`turbo.json` `docs#test`); confirm how before adding the file.

## Scope

**In scope**: `scripts/check-changeset.ts`, `scripts/check-changeset.test.ts` (create), the sentence in `.github/CONTRIBUTING.md` that describes the check. **Out of scope**: `packages/logixlysia/README.md` edits needing a changeset (docs-only, stay exempt); workflows.

## Steps

1. Also require a changeset when `packages/logixlysia/bunup.config.ts` changes, or when a field of `packages/logixlysia/package.json` that consumers see changes: every field except `version`, `devDependencies` and `scripts`. Compare the base's parsed JSON (`git show <base>:<path>`) with the working tree's, so a dev-dependency bump or reformatting stays exempt. Name the changed file or field in the failure message.
2. Tests, each in its own temp repo: `src/` change without a changeset fails; with one passes; a changeset that names another package fails; `dependencies` change fails; `devDependencies`-only change passes; `bunup.config.ts` change fails; README-only change passes; a release commit (touches `CHANGELOG.md`) passes; no base with `CI` set fails; no base without `CI` passes.

**Verify**: the new tests pass; each guard removed by hand fails at least one of them; `bun run check` exits 0.

## STOP conditions

- The version script's own commit (`changeset version`) would fail the new check.

## Maintenance notes

A Dependabot bump of a runtime dependency now needs a changeset pushed to its branch. That is the point: without one the bump is never released.

## Git workflow

- Branch `improve/p20c-332-changeset-gate-covers-what-ships` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
