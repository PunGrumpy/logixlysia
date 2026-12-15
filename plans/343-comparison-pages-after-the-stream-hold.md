# Plan 343: The comparison pages match the held event streams and OTLP gzip

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 45504a8a..HEAD -- apps/docs/content/comparison.mdx apps/docs/content/migration-from-evlog.mdx`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: 335, PR #875, PR #876
- **Category**: docs
- **Planned at**: commit `45504a8a`, 2026-12-15

## Why this matters

#876 writes the access line of a returned SSE, NDJSON or AI SDK UI message stream when its body ends, and #875 adds OTLP gzip. The comparison and migration pages describe the behaviour before both, so a reader would query the wrong line for AI usage.

## Current state

- `comparison.mdx`, AI row: "a call that outlives the response reports on a later line".
- `migration-from-evlog.mdx`: the AI section says a returned `Response` writes its access line first; the Lambda section names only generators; the OTLP row does not mention `compression` or the missing `protocol` option.

## Scope

**In scope**: the two pages. **Out of scope**: `integrations/ai.mdx`, updated by #876.

## Steps

1. Correct the sentences above. Keep `toTextStreamResponse()` as the case that still reports on a later line.
2. Say in the Lambda section that a returned event stream needs its copy read before the flush.

**Verify**: probe a returned SSE and a `text/plain` stream: lines recorded at `flushLogixlysia()` before and after reading a clone. `bun run check` exits 0.

## STOP conditions

- The probe disagrees with the text.

## Git workflow

- Branch `improve/p20c-343-comparison-pages-after-the-stream-hold` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
