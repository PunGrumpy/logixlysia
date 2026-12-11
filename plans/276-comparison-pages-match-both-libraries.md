# Plan 276: The comparison and migration pages match both libraries as they ship today

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8c320ff..HEAD -- apps/docs/content/comparison.mdx apps/docs/content/migration-from-evlog.mdx apps/docs/content/features/request-context.mdx apps/docs/scripts/typecheck-snippets.ts`. Any change there since this plan was written is a STOP condition until the excerpts below are compared with the live files.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `8c320ff`, 2026-12-11

## Why this matters

`comparison.mdx` and `migration-from-evlog.mdx` are where a user deciding between the two libraries, or moving from one to the other, reads what each does. Both pages were last checked before this pass. Since then Logixlysia shipped `log.fork`, `log.discard`, `request.route`, a catalog-wide `link` and per-entry `meta` on `defineErrors` (#840), `toolCalls` on `aiMiddleware` (#838), `maxConcurrentRequests` on adapters (#831) and Sentry `issues: true` (#844), and the reference library (published 2.40.1) gained a catalog with `link` and `meta`, and detects Vercel's `waitUntil` by itself. A page that is wrong about either side costs trust in the whole docs site. Users asking how to log the signed-in Better Auth user have no recipe.

## Current state

- `apps/docs/content/comparison.mdx` (47 lines): feature matrix with three columns. Row 23, `Structured errors (why / fix)`, says the reference has only `createError`; its `defineErrorCatalog` exists in 2.40.1 (`dist/catalog.d.mts` of the published tarball). Row 20 lists 13 drain adapters; that is still right (Polylane is only a pending changeset at reference commit `b6242c7`, `.changeset/polylane-adapter.md`, and absent from the published 2.40.1 package's `exports`). No rows for fork, discard, audit, matched route, serverless flush, Sentry Issues, delivery concurrency or Better Auth. The Benchmarks section has no numbers; it stays.
- `apps/docs/content/migration-from-evlog.mdx` (229 lines): line 40 says the reference `waitUntil` "maps to `config.waitUntil`, which takes the same function", and omits that the reference finds Vercel's `waitUntil` itself (`dist/integration-*.mjs`: `options.waitUntil ?? spec.extractWaitUntil?.(ctx) ?? getVercelWaitUntil()`). Line 115 maps `ai.estimatedCost` to `ai.costUsd` without saying the reference's own `ai.costUsd` is a provider-reported cost (`src/ai/index.ts:220-225`). Line 218 describes the reference catalog without `link`/`meta` and says nothing of its `${prefix}.${KEY}` code shape or call-site overrides (`src/catalog.ts:52-61`). No section for `log.fork`, `log.discard`, `log.audit`, Better Auth.
- Logixlysia facts, at `8c320ff`: `defineErrors(definitions, { link, prefix })`, code `prefix + key`, call site passes only `cause`/`internal` (`packages/logixlysia/src/errors.ts:181`, `391-440`). `log.fork`, `runJob`: `apps/docs/content/features/background-jobs.mdx:71-97`. `log.discard()` keeps error lines and 4xx+ access lines: `features/filtering.mdx:112`. `request.route`: `features/transports.mdx:61`. No Vercel auto-detection: `grep -rn VERCEL packages/logixlysia/src` finds only enricher env vars. `toolCalls` names only, `costUsd` from `prices`: `integrations/ai.mdx:35-39`.
- Reference Elysia plugin records `path` (URL pathname), no route pattern (`src/elysia/index.ts:64-69`). Its pipeline sends one batch at a time (`src/pipeline.ts:461-472`, a `while` loop that awaits each send).
- Snippet check: `apps/docs/scripts/typecheck-snippets.ts` compiles every ```ts block against `packages/logixlysia/src`. `better-auth` is not installed, so the recipe's `auth` comes from a typed global added next to `db`, `getUserById` (`GLOBALS`, line 101). Do not edit `apps/docs/scripts/check-exports-and-links.ts` (plan 271 owns it).

## Commands you will need

| Purpose     | Command                             | Expected on success |
| ----------- | ----------------------------------- | ------------------- |
| Install     | `bun install`                       | exit 0              |
| Docs checks | `cd apps/docs && bun run typecheck` | exit 0              |
| Full gate   | `bun run check` (repo root)         | exit 0              |

## Scope

**In scope**: `apps/docs/content/comparison.mdx`, `apps/docs/content/migration-from-evlog.mdx`, `apps/docs/content/features/request-context.mdx` (Better Auth recipe), `apps/docs/scripts/typecheck-snippets.ts` (one typed global).

**Out of scope**: anything under `packages/logixlysia/src` (no changeset); `check-exports-and-links.ts`; nav files (no new page); naming the reference library on any other page; benchmark numbers.

## Git workflow

- Branch `improve/p19-276-comparison-pages-match-both-libraries` from `origin/main`.
- Commits like `docs(comparison): ...`, `docs(request-context): ...`. No AI credit, no trailers.
- Do not push or open a PR.

## Steps

### Step 1: Better Auth recipe

Add `auth` to `GLOBALS` with the shape the docs use (`api.getSession({ headers })` resolving to `{ session, user } | null`, and `handler`). Add a section "Identifying the user" to `features/request-context.mdx`: Better Auth's macro-with-`resolve` pattern, plus `log.mergeContext({ userId: session.user.id })`; say which adapters read `context.userId`.

**Verify**: `cd apps/docs && bun run typecheck` → exit 0.

### Step 2: Comparison matrix

Fix the structured-errors cell; add rows for matched route, fork/discard, audit, serverless flush, Sentry Issues, delivery concurrency, Better Auth; mention `toolCalls`/cost in the AI row. Neutral wording, each claim traceable to a source above.

### Step 3: Migration page

Rewrite the `waitUntil` paragraph; add a section mapping `log.fork`, `log.discard`, `log.audit` (none), Better Auth `identifyUser` (recipe link); fix the AI cost sentence and add `toolCalls`/`toolInputs`; update the catalog paragraph; add `issues` to the Sentry row.

**Verify**: `bun run check` → exit 0.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] `git diff --stat origin/main...HEAD` lists only the four in-scope files
- [ ] `git grep -il evlog -- 'apps/docs/content/**/*.mdx' ':!apps/docs/content/comparison.mdx' ':!apps/docs/content/migration-from-evlog.mdx'` is empty (nav files name the migration page's slug; that is expected)

## STOP conditions

- A claim in the steps does not hold against the reference source or the published 2.40.1 build.
- The recipe needs a Logixlysia API change or a new package subpath.
