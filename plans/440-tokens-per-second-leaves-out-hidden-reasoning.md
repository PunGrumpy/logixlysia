# Plan 440: `tokensPerSecond` does not count reasoning tokens made before the first text

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/ai.ts apps/docs/content/integrations/ai.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW (the number changes for reasoning models) · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p24-440-tokens-per-second-leaves-out-hidden-reasoning`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

For a streamed call the clock starts at the first text, but all output tokens are divided by the time since then. A reasoning model makes most of its tokens before that. A stream with 2,000 reasoning tokens, then 20 text tokens in 200 ms, is logged as 10,055 tokens per second instead of about 100, so the field cannot compare models.

## Current state

`packages/logixlysia/src/ai.ts` (~line 308):

```ts
      tokensPerSecond:
        outputTokens !== undefined && msStreaming > 0
          ? outputTokens / (msStreaming / MS_PER_SECOND)
          : undefined,
```

`outputTokens` is `usage.outputTokens.total`; `usage.outputTokens.reasoning` is reported when the provider knows it. `msToFirstChunk` is set at the first `text-delta`. `apps/docs/content/integrations/ai.mdx:60` documents the field as output tokens over the time from first text to finish.

## Scope

In: `packages/logixlysia/src/ai.ts`, its middleware tests under `packages/logixlysia/__tests__/ai/`, that docs row, a changeset.

Out: `msToFirstChunk`, every other field, the cost.

## Steps

1. Subtract the reported reasoning tokens. With none reported the value stays as it is. When nothing is left, or the provider reports more reasoning than output, leave the field out.
2. Tests: with, without, and only reasoning tokens.
3. Docs: the row says that reasoning tokens are left out.

## Changeset

Patch.

## STOP conditions specific to this plan

- A provider's `total` leaves reasoning out. Check the type's comment in `@ai-sdk/provider`; if it says so, stop.

## Maintenance notes

If reasoning is ever timed on its own, it needs its own field.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
