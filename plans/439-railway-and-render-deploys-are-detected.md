# Plan 439: `deploymentEnricher` finds the commit and region on Railway and Render

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/enrichers.ts apps/docs/content/features/enrichers.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: direction · **Depends on**: 438 (same file)
- **Branch**: `improve/p24-439-railway-and-render-deploys-are-detected`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

`deploymentEnricher()` with no options is meant to work from what the platform sets, and on Railway and Render, two common hosts for a long-running Bun server, it adds no commit and no region. `GITHUB_SHA` is set in CI, not in the running service.

## Current state

`packages/logixlysia/src/enrichers.ts` (~line 420): `DEPLOYMENT_VARIABLES` lists the variables per field, first set wins: `commit` from `COMMIT_SHA`, `GITHUB_SHA`, `VERCEL_GIT_COMMIT_SHA`, `CF_PAGES_COMMIT_SHA`; `region` from `VERCEL_REGION`, `AWS_REGION`, `FLY_REGION`. The option comments above it and the table in `apps/docs/content/features/enrichers.mdx` (~line 88) repeat the lists. Documented by the vendors: `RAILWAY_GIT_COMMIT_SHA` and `RAILWAY_REPLICA_REGION` (docs.railway.com/reference/variables), `RENDER_GIT_COMMIT` (render.com/docs/environment-variables). Render documents no region variable.

## Scope

In: the two lists, the two option comments, the docs table, the enricher tests, `packages/logixlysia/__tests__/_helpers/clean-env.ts` if it clears such variables, a changeset.

Out: the Datadog repository tag: neither host names the git server in a variable, so a URL would be a guess.

## Steps

1. Append the new variables at the end of each list, so a variable read today keeps its priority. Test each, and one case where an older variable wins.
2. Update the comments and the table in the same order.

## Changeset

Minor.

## STOP conditions specific to this plan

- A vendor page no longer lists the variable.

## Maintenance notes

A new platform goes at the end of the lists.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
