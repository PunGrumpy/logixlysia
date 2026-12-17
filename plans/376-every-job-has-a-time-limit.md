# Plan 376: Every CI job has a time limit

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat e0fb5114..HEAD -- .github/workflows`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: ci
- **Planned at**: commit `e0fb5114`, 2026-12-17

## Why this matters

A job with no `timeout-minutes` runs for up to GitHub's default of 360 minutes. The suite starts dozens of child processes and tests that processes exit, so a regression there is a hang, not a failure. The jobs that run the suite and the two release jobs have no limit. react-doctor, the reference for this pass, limits its test, lint, typecheck and publish jobs.

## Current state

Without a limit: `dependency-review.yml:14`, `docs-redeploy.yml:12`, `labeler.yml:13`, `preview-release.yml:27`, `release.yml:16`, `release.yml:57`, `release.yml:143`, and in `validate.yml` the jobs `code-quality`, `elysia-2`, `node` and `demo-smoke` (`validate.yml`'s `security` calls a reusable workflow, which cannot take the key). Whole Validate runs take one to five minutes; release runs about three.

## Scope

**In scope**: `timeout-minutes` on those jobs. **Out of scope**: everything else in the workflows, including `security.yml`'s 360 (CodeQL's template).

## Steps

1. Add `timeout-minutes` after `runs-on`: 15 for jobs that install and test, 20 for release jobs that publish, 5 for the labeler, the dependency review and the deploy hook, 10 for the preview.
2. **Verify**: `docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.12` reports nothing new against `origin/main`.

## Done criteria

- [ ] Every job with `runs-on` has `timeout-minutes`
- [ ] `bun run check` exits 0 from the repository root
- [ ] `git status --short` and `git diff --stat origin/main` list no file outside the scope

## STOP conditions

- A job's recent runs took more than half its new limit (`gh run view <id> --json jobs`).
- A verification fails twice after a reasonable fix.

## Maintenance notes

A new job needs a limit too.

## Git workflow

- Branch `improve/p21b-376-every-job-has-a-time-limit` from `origin/main`. Conventional Commits subjects such as `fix(output): handle empty log paths`, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
- A change to `packages/logixlysia/src` needs `.changeset/<slug>.md` with the front matter line `'logixlysia': patch` and one or two plain sentences for the changelog.
