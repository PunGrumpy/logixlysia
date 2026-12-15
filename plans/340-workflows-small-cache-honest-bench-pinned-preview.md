# Plan 340: The turbo cache stays small, a failed bench fails, and the preview publisher is pinned

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- .github/workflows/validate.yml .github/workflows/preview-release.yml .github/workflows/terminal-recording.yml .github/workflows/bench.yml package.json`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: ci / security
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

- The repository's Actions cache holds 11.1 GB, over GitHub's 10 GB limit, so useful entries are evicted. 43 `Linux-turbo-code-quality-2-*` entries hold about 9.4 GB at 218 MB each. They carry docs builds the Test job stopped running in #847; `restore-keys` copies them forward on every push. A fresh `turbo run test` writes 124 KB.
- `bench.yml` pipes vitest into `tee` under `bash -e` with no `pipefail`, so a crashed benchmark gives a green job.
- `preview-release.yml` runs `bun x pkg-pr-new publish`, whatever version npm serves that day, on every push. Every action is pinned by SHA.

## Current state

- `validate.yml:64-69,116-121,212-215`, `preview-release.yml:43-48`, `terminal-recording.yml:48-53`: `path: .turbo`, key `...-turbo-<job>-<index>-<sha>`, `restore-keys` with the prefix.
- `bench.yml`, step "Bench head and compare": `... 2>&1 | tee "$RUNNER_TEMP/bench-compare.txt"`, then a `cp`. The summary step reads that file.
- `preview-release.yml`: retry loop around `bun x pkg-pr-new publish ./packages/logixlysia`. `pkg-pr-new` is in no manifest.

## Scope

**In scope**: those workflows, root `package.json` and `bun.lock` for the one dev dependency. **Out of scope**: permissions, triggers, the labeler, which jobs exist.

## Steps

1. Start each turbo cache from a new prefix once, and keep it from growing: before the cache is saved, delete entries this run neither wrote nor could reuse soon (for example files in `.turbo/cache` older than 7 days). Check that Turbo 2.11 has no setting for this first.
2. `set -o pipefail` in the bench step; write the summary and the artifact even when it fails, if the file exists.
3. Add `pkg-pr-new` at its current version as a root dev dependency and run it through the lockfile. Keep the retry loop.

**Verify**: `actionlint` passes; run the prune command against a copied `.turbo` holding an old and a new file; `bash -e` runs the bench step's pipeline with a failing left side and exits non-zero; `bunx bun@1.3.14 install --frozen-lockfile` exits 0; `bun run check` exits 0.

## STOP conditions

- Adding `pkg-pr-new` brings a new advisory of high severity or above.

## Maintenance notes

Pushing this needs a token with the `workflow` scope.

## Git workflow

- Branch `improve/p20c-340-workflows-small-cache-honest-bench-pinned-preview` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
