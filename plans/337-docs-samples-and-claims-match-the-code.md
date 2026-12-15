# Plan 337: Docs samples and statements match what the code does

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- apps/docs/content SECURITY_MODEL.md apps/docs/components/home/hero-format.ts`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

Several pages show output the plugin does not print or state a rule the code does not follow. Two of them lose data for whoever copies them: the Elasticsearch example drops rejected documents without a word, and OTLP users query an attribute that is never sent.

## Current state, each probed or read at `612274d5`

Docs paths are under `apps/docs/content/`, source under `packages/logixlysia/src/`.

1. `examples.mdx:247-266` Elasticsearch `_bulk` example has no `rejected` hook; `features/transports.mdx:79-102` has it and explains why (a 200 can hold failed items).
2. `features/request-context.mdx:134` says the Sentry, Datadog and OTLP adapters send `userId` as their user attribute. OTLP (and HyperDX, built on it) does so only with `semanticConventions: true` (`adapters/otlp-core.ts:223`).
3. `faq.mdx:343` says pretty printing needs development mode. Nothing reads `NODE_ENV`; the `prod` and `json` presets set `prettyPrint: false` (`config/resolve-options.ts:515,525`).
4. `integrations/pino.mdx:209,228,245` says `config.transports` receives only HTTP request logs. It receives every line written through Logixlysia's logger: handler lines, access lines, `runJob` and WebSocket lines. Not `store.pino` lines.
5. `features/presets.mdx:43` says `timestamp` is the time of the write. It is when the line was logged (`types/config.ts:7-11`).
6. `examples.mdx:212,220` puts Elysia's `code` (a string such as `NOT_FOUND`) in a field named `status`. `examples.mdx:225` titled "JSON Format for Error Logs" shows an INFO 200 line.
7. Output samples: `features/background-jobs.mdx:31` shows no context although the text says it carries it; `features/formatting.mdx:74` shows status 200 and a handler message on one line, which are two lines; `features/presets.mdx:36` and the payload samples in `adapters/{axiom,better-stack,clickhouse,hyperdx,posthog}.mdx` and `apps/docs/components/home/hero-format.ts:138-141` leave out `request.route`.
8. `SECURITY_MODEL.md:39` leaves URL passwords and `Bearer`/`Basic` credentials out of the built-in patterns (`configuration.mdx:95`). `features/testing.mdx:116` leaves out `waitFor`'s `{ timeoutMs }` (`testing.ts:88-91`).

## Scope

**In scope**: the files named above and `apps/docs/scripts/hero-format.test.ts`. **Out of scope**: `packages/logixlysia/src`; the comparison and migration pages; `introduction.mdx`, `README.md` and `skills/` (plan 338); pages not listed.

## Steps

Fix each item. Produce every output sample by running the documented config against the built package (`bun run build --filter logixlysia`) and paste what it prints. For an adapter payload, capture the request body with a local `Bun.serve`. One commit per page or per related group.

**Verify**: `bun run check` exits 0. The report quotes, per item, the probe output the new text rests on.

## STOP conditions

- A probe shows the docs were right and this plan is wrong. Skip that item and report it.

## Git workflow

- Branch `improve/p20c-337-docs-samples-and-claims-match-the-code` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
