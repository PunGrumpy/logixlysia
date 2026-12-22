# Plan 442: the playground smoke job starts with the other jobs

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- .github/workflows/validate.yml`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: dx · **Depends on**: none
- **Branch**: `improve/p24-442-the-playground-smoke-job-does-not-wait`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

In six green runs on `main` the `Validate` workflow took 119 to 141 s, and every job but one was done by 86 to 105 s. `demo-smoke` waits for `code-quality` and takes nothing from it: it checks out, installs and builds for itself. That wait costs 33 to 38 s on every push and pull request.

## Current state

`.github/workflows/validate.yml`, job `demo-smoke`:

```yaml
    needs:
      - code-quality
```

## Scope

In: `.github/workflows/validate.yml`.

Out: every other job and workflow. Test shards were measured and rejected: the coverage threshold applies per file, so each shard fails it, and CodeQL ends as late as the test job does.

## Steps

1. Remove the three lines. 2. Check the file with `actionlint` if it is installed, else parse it as YAML.
3. The contributing page may say what CI runs and in which order; fix it if it does.

## Changeset

None, no published file changes.

## STOP conditions specific to this plan

- Another job or a branch rule needs `demo-smoke` to run last.

## Maintenance notes

If the job ever takes an artifact from another job, the edge comes back.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
