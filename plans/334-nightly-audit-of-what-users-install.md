# Plan 334: A nightly job fails when an advisory reaches what users install

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- .github/workflows/security.yml`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: 330
- **Category**: security / ci
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

Nothing separates an advisory in the published package's dependency tree from the dozens in the docs site and the tooling. `dependency-review` judges only what a pull request adds. An advisory published later against `pino`, `pino-pretty` or `chalk` goes unnoticed.

## Current state

- `.github/workflows/security.yml` runs CodeQL on `schedule` (daily) and on `workflow_call` from `validate.yml`. It has no top-level `permissions` block; the codeql job sets its own.
- Bun 1.4: `bun audit --production` in `packages/logixlysia` checks 45 packages, reads only the lockfile, and after plan 330 prints `No vulnerabilities found`. The pinned Bun 1.3.14 has no `--production`.

## Scope

**In scope**: `.github/workflows/security.yml`. **Out of scope**: pull-request checks. An advisory published by someone else must not turn an unrelated pull request red.

## Steps

1. Add a job `runtime-advisories` with `if: github.event_name == 'schedule'`, `permissions: contents: read`, `timeout-minutes: 5`: checkout with `persist-credentials: false`, setup-bun at `1.4.5` (same pinned action SHA the other workflows use), then `bun audit --production` with `working-directory: packages/logixlysia`. Comment why the version differs from the pin and why it is nightly only.
2. Check that a `workflow_call` from a push does not run it: `github.event_name` is the caller's event.

**Verify**: run the exact command on Bun 1.4.5 against `main`'s old lockfile (non-zero exit, names `fast-copy`) and against plan 330's (exit 0). `bun run check` exits 0. Parse the YAML, with `actionlint` if available.

## STOP conditions

- `bun audit` needs an install first, or exits 0 with advisories found.

## Git workflow

- Branch `improve/p20c-334-nightly-audit-of-what-users-install` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
