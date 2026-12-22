# Plan 445: the comparison page matches the other library's current release

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- apps/docs/content/comparison.mdx apps/docs/content/migration`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: docs · **Depends on**: none
- **Branch**: `improve/p24-445-the-comparison-page-matches-the-current-releases`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

The other library on the comparison page released a new version on 2026-12-18, and three statements about it are out of date. All three understate it, on the page readers use to choose. The current passes had put this off until that release.

## Current state

`apps/docs/content/comparison.mdx`: line 24 says it has 13 drain adapters; the release adds Polylane, which makes 14 by the page's own count. Line 15 says that after `log.discard()` only an error or an audit record is still sent; a returned `5xx` now is too. Line 45 lists the frameworks its CLI scores; SvelteKit is missing. "It does not support Elysia" on that line is still true of the released CLI and stays.

## Scope

In: `apps/docs/content/comparison.mdx`, and its migration page if the same claim is there.

Out: every other page: the library is named only on the comparison and migration pages.

## Steps

1. Check each claim against the published packages (`npm view`, then `npm pack` into a new empty folder, read only), not against its main branch.
2. Correct the three places, in the wording the rows already use.

## Changeset

None, no published file changes.

## STOP conditions specific to this plan

- The published package does not show one of the three.

## Maintenance notes

Its CLI has Elysia support on its main branch. When that is released, line 45 is wrong.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
