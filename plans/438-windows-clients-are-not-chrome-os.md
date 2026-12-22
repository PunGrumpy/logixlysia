# Plan 438: `userAgentEnricher` does not report PowerShell and Office as ChromeOS

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/enrichers.ts`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: 437 (same file)
- **Branch**: `improve/p24-438-windows-clients-are-not-chrome-os`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

The ChromeOS pattern is `/cros/iu`, which is inside `Microsoft`, and it is tried before Windows. `Mozilla/5.0 (Windows NT 10.0; Microsoft Windows 10.0.19045; en-US) PowerShell/7.4.1` and Office and Outlook agents are logged with `ua.os: 'ChromeOS'`.

## Current state

`packages/logixlysia/src/enrichers.ts` (~line 121): `['ChromeOS', /cros/iu],` in `OPERATING_SYSTEMS`, where the first match wins. A real Chromebook sends `X11; CrOS x86_64 14541.0.0`.

## Scope

In: that one pattern, the user agent tests under `packages/logixlysia/__tests__/enrichers/`, a changeset.

Out: the other patterns and their order.

## Steps

1. Match `CrOS` as a word. Test the PowerShell agent, an Outlook agent (`Microsoft Office/16.0 (Windows NT 10.0; Microsoft Outlook 16.0.17328; Pro)`) and a Chromebook on both `x86_64` and `aarch64`.

## Changeset

Patch.

## STOP conditions specific to this plan

- None beyond the general ones.

## Maintenance notes

The other OS patterns have no such overlap today; check for one before adding a short name.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
