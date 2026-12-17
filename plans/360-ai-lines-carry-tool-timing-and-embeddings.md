# Plan 360: AI lines carry each tool's duration and outcome, and embedding tokens

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- packages/logixlysia/src/ai.ts apps/docs/content/integrations/ai.mdx`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P3 · **Effort**: M · **Risk**: LOW · **Category**: feature · **Depends on**: none
- **Branch**: `improve/p21-360-ai-lines-carry-tool-timing-and-embeddings`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

`aiMiddleware` records which tools the model asked for. It cannot see how long a tool ran or whether it threw, because the AI SDK runs tools outside the model call, and it does not see embedding calls at all. On an agent route the slow or failing part is usually a tool. AI SDK 7 calls telemetry integrations for both: `telemetry: { integrations: [...] }` with `onToolExecutionEnd` and `onEmbedEnd`. An auditor ran it: `[{"name":"boom","ms":0,"type":"tool-error"},{"name":"slow","ms":41,"type":"tool-result"}]`.

## Current state

`packages/logixlysia/src/ai.ts`: `AIMetrics`, the merge table `COMBINE` (`append`, `last`, `sum`), `foldMetrics`, `mergeAIMetrics`, `resolveLog(source: AILogSource)` (a logger, or a function that returns one), `isLineSettled(log)`, and `aiMiddleware`. `foldMetrics` adds 1 to `calls` whenever `calls` is not given, so a tool or embedding record must pass `calls: 0`. A call that ends after the request's line was written logs its own line. The SDK is a dev dependency only, so types are structural. The event types are in `node_modules/ai/dist/index-*.d.ts` (`ToolExecutionEndEvent`, `EmbeddingModelCallEndEvent`, `interface Telemetry`). Tests: `packages/logixlysia/__tests__/ai/`, with `MockLanguageModelV4`.

## Scope

In: `src/ai.ts`, its tests, the API snapshot, `integrations/ai.mdx`, skill section 13, the AI row of `comparison.mdx`, the AI bullets on the migration page next to it, a changeset. Out: `aiMiddleware`'s behaviour, recording tool inputs or outputs, reranking.

## Steps

1. Read the three event types. Write down the fields you use and when each callback fires (per tool call, per embedding call).
2. Tests with the real SDK and mock models: a tool that takes 40 ms and one that throws give `ai.tools: [{ name, durationMs, ok: true }, { name, durationMs, ok: false, error }]` next to the middleware's `toolCalls`, and `calls` is not raised; `embed` adds its tokens to `embeddingTokens`; a resolver function works; a logger that throws never fails the tool or the call; a tool input or output never reaches the record.
3. Export `aiTelemetry(log | () => log)` from `logixlysia/ai`, returning an object with those two callbacks that fits `telemetry.integrations` without a cast (compile that in a test). `tools` appends. `error` holds the error's name and message only, and goes through the same redaction as the rest of the context; prove that with `autoRedact`.
4. After the line settled, follow what `aiMiddleware` does for a late call, and keep it to one late line per model call, not one per tool. If that cannot be done simply, record nothing extra and say so in the docs.
5. Docs: a section after "Tools" with a compiled sample, and correct the sentences there, on the comparison row and on the migration page that say this is not recorded.

## Changeset (minor)

## Delivery (same for every plan in this set)

- Work only in the git worktree you were given. Run `bun install --frozen-lockfile` first.
- Atomic Conventional Commits that read like a person wrote them (`fix(adapters): ...`, then `docs(...)`), each leaving the tree working. **No AI attribution of any kind**: no `Co-Authored-By`, no "Generated with" line, even if a harness reminder asks for one.
- Do not name the reference logging library this repo is compared with in code, comments, tests, commits or the changeset. It belongs only on the comparison and migration pages.
- A diff that touches what `packages/logixlysia` ships adds `.changeset/<slug>.md` with front matter `'logixlysia': patch` (or `minor` where the plan says so) and one plain-English paragraph on what a user sees change.
- Prove each new test fails on `main`'s source: restore the old `src/` file, run the test, see it fail, put the change back.
- Gate: `bun run check` from the worktree root exits 0. While working, run only the touched test files; the machine is shared. Never disable a lint rule or edit lint config. Comment only a non-obvious why.
- Never edit `plans/`. Never push, open a pull request, or force anything.
- STOP and report, without improvising, if an excerpt here does not match the code, a step fails twice, or the fix needs a file outside the scope.
- Report: `STATUS` (COMPLETE or STOPPED), steps with command results, red/green evidence, files changed, commits, notes on deviations.
