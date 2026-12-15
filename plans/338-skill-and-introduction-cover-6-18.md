# Plan 338: The agent skill, the introduction and the READMEs cover what 6.15 to 6.18 added

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- skills/logixlysia/SKILL.md apps/docs/content/introduction.mdx README.md packages/logixlysia/README.md apps/elysia/README.md turbo.json`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

Coding agents read the skill instead of the docs site, and the home page's "Read the docs" button opens the introduction. Neither mentions features users ask for, and the skill's Elasticsearch example loses rejected documents. The example app's own "Getting started" fails on a fresh clone.

## Current state

- `skills/logixlysia/SKILL.md` never mentions `maxConcurrentRequests`, Sentry `issues`, `toolCalls`, `redactKeys` or `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS`. Its Elasticsearch example (section 7) lacks the `rejected` hook shown in `apps/docs/content/features/transports.mdx:79-102`. Its `useLogger()` example uses `log?.info`, though the function always returns a logger (`packages/logixlysia/src/context/storage.ts:92-100`).
- `apps/docs/content/introduction.mdx:10-23` lacks entries the root `README.md:115-133` has: matched route, serverless, discard, error catalog, background jobs, AI cost, testing. Both say `autoRedact` "masks PII by pattern"; it also masks by key name and masks secrets (`apps/docs/content/configuration.mdx:91-95`).
- `apps/elysia/README.md` says `bun install; cd apps/elysia; bun run dev`. On a fresh clone that fails: `Cannot find package 'logixlysia'`, because the workspace package resolves to `dist/`, which is not built. `turbo.json`'s `dev` task has no `dependsOn`, so the root `bun run dev` fails the same way.

## Scope

**In scope**: those files. **Out of scope**: `packages/logixlysia/src`, other docs pages.

## Steps

1. Skill: one line or row each, in the section where a reader would look; copy the `rejected` hook; drop the `?.`. The snippets are compiled by the docs typecheck.
2. Introduction: add the missing entries with site-relative links; correct the redaction sentence there and in both READMEs.
3. Make the example app start from a fresh clone: `"dev": { "dependsOn": ["^build"], ... }` in `turbo.json`, and change the example README to a command that goes through turbo from the root (`bun run dev --filter elysia-example`; confirm the name and that Ctrl-C works). Also check the docs app still starts under the root `dev`.

**Verify**: in a fresh `git clone` of the branch, the README's commands start the server and `curl localhost:3001/checkout` answers. `bun run check` exits 0.

## STOP conditions

- `dependsOn` on a persistent task makes turbo refuse to run.

## Git workflow

- Branch `improve/p20c-338-skill-and-introduction-cover-6-18` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
