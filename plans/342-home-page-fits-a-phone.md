# Plan 342: The home page fits a phone without scrolling sideways

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- apps/docs/components/home/features.astro`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

At 320 and 375 px the whole home page is 486 px wide, so every section scrolls sideways on a phone. Found while executing plan 336.

## Current state

- `apps/docs/components/home/features.astro`: the config chips above the enrichers demo (`enrichers: [traceparentEnricher(), geoEnricher(), userAgentEnricher()]`) and the rotation demo (`logRotation: …`) are `whitespace-nowrap` and wider than a phone. They sit outside the figure's scrolling part, so they widen the page to 486 px and 420 px.

## Scope

**In scope**: those two chips. **Out of scope**: the demo tables, which scroll inside their own figure by design.

## Steps

1. Let the two chips wrap below `sm`.

**Verify**: on the built page, `document.documentElement.scrollWidth` equals `clientWidth` at 320, 375, 768, 1024 and 1280 px; `bun run check` exits 0.

## STOP conditions

- The page is still wider than the viewport for another reason: report what sticks out.

## Git workflow

- Branch `improve/p20c-342-home-page-fits-a-phone` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
