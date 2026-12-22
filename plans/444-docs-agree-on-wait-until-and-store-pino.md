# Plan 444: the skill and the configuration page agree on `waitUntil`, and say what `store.pino` does with a `URL`

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- skills/logixlysia/SKILL.md apps/docs/content/configuration.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: docs · **Depends on**: 434 (same page)
- **Branch**: `improve/p24-444-docs-agree-on-wait-until-and-store-pino`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

The agent skill tells a coding agent to pass `waitUntil` from `@vercel/functions`. The configuration page says to leave it unset on Vercel, because that function reads the request's context when it is called, and outside it the flush of a stream the client cut is lost. The skill also says the function is looked up when the line is written; since #941 it is stored when the request enters. An agent that follows the skill writes the setup the docs warn against.

Since #954 `store.pino` with `autoRedact` masks the password and the sensitive query values of a `URL` object. The page still says it does not look inside a class instance.

## Current state

`skills/logixlysia/SKILL.md`, section "Serverless delivery" (~line 300 to 312). `apps/docs/content/configuration.mdx`, section `### waitUntil` (~line 425), is right. The `store.pino` sentences are in the `autoRedact` section of the same page. The code: `packages/logixlysia/src/index.ts` (~line 670 and 696) and `src/logger/pino-key-mask.ts`. `apps/docs` has tests that read both files.

## Scope

In: those two files.

Out: source code, any other claim.

## Steps

1. Skill: on Vercel leave it unset and say why in one sentence; elsewhere pass the platform's function. Replace the `@vercel/functions` example with one that takes the function from the platform it runs on. Correct when it is looked up.
2. Page: one sentence that a `URL` object is the exception, and that a URL logged as a string through `store.pino` is not masked. Prove both with a short script first and put its output in the report.
3. Check the README files and `apps/docs/content` for the same `@vercel/functions` advice.

## Changeset

None, no published file changes.

## STOP conditions specific to this plan

- The script shows something else than this plan says.

## Maintenance notes

The configuration page is the home of the `waitUntil` rule; other places should be short and link to it.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
