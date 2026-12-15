# Plan 335: The comparison and migration pages name what a migrating app loses or must do

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- apps/docs/content/comparison.mdx apps/docs/content/migration-from-evlog.mdx`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

These pages are read by people moving a running service. Following them today can start writing phone numbers and bank accounts in clear, lose the last batch on every deploy, and drop audit records, without an error. They also offer a reason to switch that does not apply to Elysia. This is the one place the reference library (evlog, published 2.40.1) may be named.

## Current state, each checked in both sources

Reference paths are under `packages/evlog/` of its repository at `ebf2a67`.

- `migration-from-evlog.mdx:38` maps `redact: true` to `config.autoRedact: true`. The reference also masks phone numbers and IBANs by default (`src/redact.ts`, `iban`, `phone`); Logixlysia has no pattern for either. The other way round, API keys, private keys and URL passwords are opt-in there and on here.
- Shutdown. The reference flushes every pipeline on `SIGTERM` and `SIGINT` for up to 400 ms and tells users their own listener is no longer needed (CHANGELOG, #1165; `src/shared/shutdown.ts`). Logixlysia installs no signal handler (`apps/docs/content/adapters/overview.mdx:155-160` shows the handler to write). Both flush at `beforeExit`. Neither page says so.
- Arrays. `log.set({ tags: ['b'] })` appends to an earlier array (`src/logger.ts:96`); `mergeContext` replaces it. Probed: `{"tags":["b"]}`. The table at `migration-from-evlog.mdx:62` maps one to the other.
- AWS Lambda. Neither library delivers before the response on Elysia by itself. The reference's CHANGELOG (#1186) says it does, but its Elysia plugin finishes an ordinary response in `onAfterResponse`, which Elysia 1.4 queues with `setImmediate`. Probed on 2.38.0: 0 events sent when `app.handle()` resolves, 1 event 200 ms later. So say nothing about the reference on Lambda, and tell a Logixlysia user to `await flushLogixlysia(options)` after `app.handle()`, reading a generator stream's body first. (Corrected after the executor stopped here: the first draft of this plan repeated the CHANGELOG's claim.)
- AI. `migration-from-evlog.mdx:130`, `comparison.mdx:22,46` name only `toolInputs` as missing. Also without a counterpart: `prompt` and `output` capture, `createEvlogIntegration`'s per-tool duration, success and error (`ai.tools`), and `captureEmbed` (`src/ai/index.ts:113,123,153-166,298`). The reference's Elysia plugin holds the event of an SSE, NDJSON or AI UI message stream until it ends, so its usage is on the request's event (`src/elysia/index.ts:157-170`, `src/shared/streamResponse.ts:49-56`).
- `comparison.mdx:44` offers the CLI that scores an app's entry points. It supports Nuxt, Nitro, Next.js, TanStack Start, Hono, Express and Fastify, and fails on an Elysia app (`packages/cli/src/lib/frameworks/index.ts:21`).
- `migration-from-evlog.mdx:36` says "In Logixlysia `exclude` beats `include`" as if it were a difference; the reference does the same (`src/shared/routes.ts:4-15`).
- Audit. `log.audit()` still reaches the drains on a route the filters exclude (CHANGELOG, `audit` entry near line 81). The migration page's `mergeContext` workaround writes nothing on an excluded route.
- `comparison.mdx:19` says both redact "by key name". The reference matches keys ending in `password`, `passwd`, `secret` or `token` (`src/redact.ts:461`); Logixlysia's list is wider (`apps/docs/content/configuration.mdx:91-93`).

## Scope

**In scope**: the two pages. **Out of scope**: any other file; behaviour that is only on the reference's main branch (Polylane, a non-throwing `getLogger()`); benchmark numbers.

## Steps

1. Migration page: after the `autoRedact` sentence, state the phone and IBAN gap and give working `redactPatterns` for both (read `configuration.mdx#redactpatterns` for the accepted form). Run the patterns through the plugin in a scratch script with a phone, an IBAN, an order id, a UUID and a timestamp, and quote the output in your report. Use made-up values.
2. Migration page: add the shutdown step (link the handler in the adapters overview), the array difference with a read-then-merge alternative that compiles, the Lambda step (an awaited transport `flush()` before the handler returns; verify the call that exists), the AI options without a counterpart, the audit limit, and fix the filter sentence.
3. Comparison page: a row for delivery when the process stops; fix the AI and redaction rows; fix or drop the CLI bullet. Neutral wording, fair in both directions.

**Verify**: `cd apps/docs && bun run typecheck` exits 0 (it compiles the snippets and checks links); `bun run check` exits 0.

## STOP conditions

- A claim above does not hold in the source you can read. The reference source is cloned at the path your brief gives.

## Git workflow

- Branch `improve/p20c-335-comparison-pages-name-the-missing-pieces` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
