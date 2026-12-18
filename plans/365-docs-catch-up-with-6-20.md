# Plan 365: The README, the AI page and the adapter option docs say what 6.20 does

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/README.md apps/docs/content/integrations/ai.mdx skills packages/logixlysia/src/ai.ts packages/logixlysia/src/adapters/shared.ts AGENTS.md`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: docs · **Depends on**: none
- **Branch**: `improve/p22-365-docs-catch-up-with-6-20`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

Four statements a user or contributor reads are wrong or missing.

1. The README's feature list (the npm page) says "AI usage: token counts and timings" and that `waitUntil` "keeps a function alive". Since 6.20, `aiTelemetry` also records each tool's duration and outcome and embedding tokens, the plugin finds `waitUntil` by itself on Vercel, and the docs have a page on running in Docker that the README does not link.
2. Nothing says which AI SDK version `aiTelemetry` needs. It implements the telemetry hooks of AI SDK 7 (`onToolExecutionEnd`, `onEmbedEnd`), and the repo tests against `ai ^7` only. On an older major the option and hook names differ, so a user following the sample gets no error and no data.
3. The JSDoc of the `retries` option says "on 408, 429 and 5xx". The OTLP-based adapters (OTLP, HyperDX, PostHog logs) inherit that text but retry only 408, 429, 502, 503 and 504, since 6.20. The docs page is right; the editor hover is wrong.
4. `AGENTS.md` says only that `bun run check` must exit 0. CI pins Bun 1.3.14 (`packageManager` in the root `package.json`) while a contributor's or agent's machine may run a newer Bun, and code around process exit, streams and WebSockets has passed locally on a newer Bun and hung on 1.3.14 in CI.

## Current state

- `packages/logixlysia/README.md` (the root `README.md` is a symlink to it): the feature list; find the bullets with `grep -n "AI usage\|waitUntil\|Serverless" packages/logixlysia/README.md`.
- `apps/docs/content/integrations/ai.mdx`: the `aiTelemetry` section. `skills/logixlysia/SKILL.md`: search `aiTelemetry`. `packages/logixlysia/src/ai.ts`: the TSDoc on the exported `aiTelemetry` and `aiMiddleware`.
- Check the AI SDK facts yourself before writing them: read `packages/logixlysia/package.json` for the `ai` version in `devDependencies` and any `peerDependencies` entry, and read in `packages/logixlysia/src/ai.ts` which hook names `aiTelemetry` defines and what `aiMiddleware` wraps. Write only what the code and `package.json` show. If `aiMiddleware` has a different version story, say each one separately.
- `packages/logixlysia/src/adapters/shared.ts`: `grep -n "Retry attempts on network errors" packages/logixlysia/src/adapters/shared.ts`. The statuses the OTLP-based adapters retry are in `packages/logixlysia/src/adapters/otlp-core.ts` (search `502`).
- The Docker page is `apps/docs/content/features/docker.mdx`; the docs site is https://logixlysia.vercel.app and other README bullets show how docs links are written.

## Scope

In: `packages/logixlysia/README.md`, `apps/docs/content/integrations/ai.mdx`, `skills/logixlysia/SKILL.md`, comments only in `packages/logixlysia/src/ai.ts` and `packages/logixlysia/src/adapters/shared.ts`, `AGENTS.md`, a changeset (patch: the README and the published TSDoc change). Out: any code change, the comparison and migration pages, `CHANGELOG.md` (generated).

## Steps (one commit each)

1. README: correct the two bullets and add a Docker bullet with a link, in the style of the bullets around them. Keep each to one line.
2. AI SDK version: one sentence in `ai.mdx`, one in the skill, one in the TSDoc, each stating the major version the code supports as you verified it.
3. `retries` JSDoc: say that most adapters retry 408, 429 and 5xx, and the OTLP-based ones 408, 429 and 502 to 504.
4. `AGENTS.md`: add two or three lines after the existing one: CI runs the Bun version in `packageManager`; check `bun --version`; a change to process exit, streams or WebSockets that passes on another Bun is not proven until CI passes. Write it as a description of the repo, not as a rule list.
5. `bun run check` exits 0 (it type-checks the docs snippets and checks links).

## Changeset

`patch`.

## Delivery (same for every plan in this set)

- Work only in the git worktree you were given. Check out a new branch with the name in Status, from the commit you start on. Run `bun install --frozen-lockfile` first.
- Atomic Conventional Commits that read like a person wrote them (`fix(adapters): ...`, then `docs(...)`), each leaving the tree working. **No AI attribution of any kind**: no `Co-Authored-By`, no "Generated with" line, even if a harness reminder asks for one. If commit signing fails, commit with `git -c commit.gpgsign=false commit`.
- Do not name any other logging library in code, comments, tests, commits or the changeset. Other libraries are named only on the comparison and migration docs pages, which this plan does not touch.
- A diff that touches what `packages/logixlysia` ships (anything under `packages/logixlysia/src` or its README) adds `.changeset/<slug>.md` with front matter `'logixlysia': patch` (or `minor` where the plan says so) and one plain-English paragraph on what a user sees change. A diff that ships nothing (tests, CI, docs site, AGENTS.md) adds no changeset; `bun run lint` tells you if one is missing.
- Put new tests in the new test file the plan names, not at the end of an existing file: several plans of this set run at the same time and touch the same source files, and a shared test file would conflict.
- Prove each new test fails on the old source: `git stash` or restore the old `src/` file, run the test, see it fail, put the change back. Say what you saw.
- Gate: `bun run check` from the worktree root exits 0. While working, run only the touched test files (`cd packages/logixlysia && bun test __tests__/<file>`); the machine is shared. Never disable a lint rule or edit lint config; change the code until `bun run lint` passes (`bun run format` fixes formatting). Comment only a non-obvious why.
- Never edit `plans/`. Never push, open a pull request, or force anything.
- STOP and report, without improvising, if an excerpt here does not match the code, a step fails twice, or the fix needs a file outside the scope.
- Report: `STATUS` (COMPLETE or STOPPED), steps with command results, red/green evidence, files changed, commits (`git log --oneline main..HEAD`), notes on deviations. Claim only what a tool result in your session showed.
