# Plan 203: `aiMiddleware` counts an interrupted stream as a failed call

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/ai.ts packages/logixlysia/__tests__/ai apps/docs/content/integrations/ai.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

`logixlysia/ai` adds token and timing metrics for AI SDK calls to the request's log line, including `ai.errors`, the number of calls that failed. The docs promise that a stream that "ended without a finish" counts. The AI SDK's provider specification in this repository (`@ai-sdk/provider` 4.0.39, used by `ai` 7.0.186) now reports that case as a finish chunk whose reason is `interrupted`, described there as "provider stream ended without a completion signal; output may be incomplete". The middleware counts only the reason `error`, so a cut-off generation is recorded as a success. A probe on `bada614` with a mock model finishing with `interrupted` gave `{"calls":1,"finishReason":"interrupted",…}` and no `errors` field.

## Current state

`packages/logixlysia/src/ai.ts:176-193`, inside the function that records a finished call:

```ts
  log: AILog,
  model: AIModelRef,
  { finishReason, usage }: AIFinish,
  startedAt: number,
  msToFirstChunk?: number
): void => {
  try {
    const inputTokens = usage.inputTokens.total
    const outputTokens = usage.outputTokens.total
    const msToFinish = performance.now() - startedAt
    const msStreaming =
      msToFirstChunk === undefined ? 0 : msToFinish - msToFirstChunk
    const failed = finishReason.unified === 'error'
    mergeAIMetrics(log, {
      cacheReadTokens: positive(usage.inputTokens.cacheRead),
      cacheWriteTokens: positive(usage.inputTokens.cacheWrite),
      errors: failed ? 1 : undefined,
      finishReason: finishReason.unified,
```

`failed` may be used further down the same function too (for the level or message of a line written after the request ended). Read the whole function before changing it.

The provider type, `node_modules/@ai-sdk/provider/dist/index.d.ts:667`:

```ts
unified: 'stop' |
  'length' |
  'content-filter' |
  'tool-calls' |
  'error' |
  'interrupted' |
  'other'
```

Docs, `apps/docs/content/integrations/ai.mdx:29`:

```md
| `errors` | Calls that failed: rejected, stream failed or ended without a finish, or finish reason `error` |
```

Tests: `packages/logixlysia/__tests__/ai/middleware.test.ts` drives the middleware with mock models; read how it builds a stream that finishes with a given reason.

## Commands you will need

Run from the repository root unless a row says otherwise. This machine has two cores, so run one test file while you iterate and the full check once at the end.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/<path>` | all pass |
| Fix formatting | `bun run format` | exit 0 |
| Lint and changeset check | `bun run lint` | exit 0 |
| Everything (lint, typecheck, build, all tests) | `bun run check` | exit 0, `0 fail` |

`bun run lint` runs oxlint and oxfmt through ultracite. Never disable a rule and never edit a lint or format config. Change the code until it passes.

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/ai.ts`
- `packages/logixlysia/__tests__/ai/middleware.test.ts`
- `apps/docs/content/integrations/ai.mdx`
- `.changeset/ai-interrupted-stream.md` (create)

**Out of scope** (do NOT touch):

- The other finish reasons. `length`, `content-filter`, `tool-calls` and `other` are not failures.
- Token accounting and the timing fields.

## Git workflow

- You are already on branch `fix/ai-interrupted-stream` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/ai-interrupted-stream.md` with exactly this shape, the bump being `patch`:

  ```md
  ---
  'logixlysia': patch
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing tests

In `middleware.test.ts`, following the existing finish-reason tests, add:

1. A streamed call whose finish chunk has `finishReason.unified === 'interrupted'` → the request's `ai` metrics have `errors: 1` and `finishReason: 'interrupted'`.
2. A non-streamed (`generate`) call that returns `interrupted` → `errors: 1`.
3. Control: a call finishing with `length` → no `errors` field.

**Verify**: `cd packages/logixlysia && bun test __tests__/ai/middleware.test.ts` → tests 1 and 2 fail (`errors` is undefined); test 3 passes.

### Step 2: Count it

In `ai.ts`, make `failed` true for both `'error'` and `'interrupted'`. Keep it one expression; if a set of failed reasons reads better, declare it as a module constant.

**Verify**: `cd packages/logixlysia && bun test __tests__/ai` → all pass.

### Step 3: Docs

Change the `errors` row in `ai.mdx` to: calls that failed: rejected, stream failed, or finish reason `error` or `interrupted` (a stream that ended without a completion signal).

**Verify**: `grep -n "interrupted" apps/docs/content/integrations/ai.mdx` → one match.

### Step 4: Changeset and full check

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- Three tests as in Step 1. Pattern: the existing finish-reason tests in `middleware.test.ts`.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] Tests 1 and 2 pass and failed before Step 2
- [ ] `grep -n "'interrupted'" packages/logixlysia/src/ai.ts` → at least one match
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- The installed mock model type in the test file rejects `interrupted` as a finish reason.

## Maintenance notes

- If the provider specification adds another "did not complete" reason, this is the one line to extend.
- How often real providers emit `interrupted` was not measured; the provider packages are not installed here.
