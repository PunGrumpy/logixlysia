# Plan 273: AI lines carry the tools the model asked to call, as `ai.toolCalls`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8589241..HEAD -- packages/logixlysia/src/ai.ts packages/logixlysia/__tests__/ai/middleware.test.ts apps/docs/content/integrations/ai.mdx` Plan 280 changes the price-table caching in `src/ai.ts` (`checkedPrices`, `checkPrices`); that difference is expected. Anything else that does not match the excerpts below is a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none (plan 280 edits another part of the same file)
- **Category**: direction
- **Planned at**: commit `8589241`, 2026-12-11

## Why this matters

`aiMiddleware` records tokens, cost, model and timings for every model call, but nothing about tools. A route that runs an agent or a chat with tools cannot answer "which tools did the model call" from its log line. The model's own output already names them: every tool call it asks for is a `tool-call` content part (generate) or stream part (stream) with a `toolName`. After this plan, `context.ai.toolCalls` lists those names, one entry per call, in order, summed across the request's model calls like the other counts. Tool inputs and outputs are never read, so nothing a user typed reaches the line through this field.

"How many steps" needs no new field: the SDK runs each step of a tool loop as one model call, and `ai.calls` already counts model calls. The docs say so.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**The metrics shape and how it aggregates**, `src/ai.ts:5-75`. `AIMetrics` is exported (public, also the argument of `mergeAIMetrics`). `COMBINE` maps each key to `'last' | 'sum'`; `foldMetrics` folds a call into a per-request `Map<string, number | string>`; values that are neither number nor string are dropped:

```ts
// src/ai.ts:51-75
type Totals = Map<string, number | string>
...
  for (const [key, rule] of Object.entries(COMBINE)) {
    const value = incoming.get(key)
    if (typeof value !== 'number' && typeof value !== 'string') {
      continue
    }
```

`foldInto` returns `Object.fromEntries(total)`, which `mergeAIMetrics` hands to `log.mergeContext({ ai })`. The context store replaces arrays rather than merging them (`mergeValue`, `src/context/request-context.ts:56-80`, only merges plain objects), so a new array each time is safe and a line already captured keeps its own copy.

**The SDK shapes** (installed `ai` 7.0.186, `@ai-sdk/provider` 4.0.39, `node_modules/@ai-sdk/provider/dist/index.d.ts`):

- `LanguageModelV4GenerateResult.content: Array<LanguageModelV4Content>` (line 751); the union includes `LanguageModelV4ToolCall` (line 563): `{ type: 'tool-call'; toolCallId: string; toolName: string; input: string; providerExecuted?: boolean; ... }`.
- `LanguageModelV4StreamPart` includes `LanguageModelV4ToolCall` too (around line 3585). The stream also has `tool-input-start` parts that carry `toolName`; providers send a `tool-call` part after them, so count only `tool-call` or a call is counted twice.
- V2 and V3 have the same `tool-call` shape (`LanguageModelV2ToolCall` line 5349, `LanguageModelV3ToolCall` line 4428). The package has no `ai` peer dependency; the docs say "Tested against `ai` 7".

**The middleware**, `src/ai.ts:130-164` (types), `182-230` (`recordCall`), `232-252` (`recordFailure`), `429-502` (`middlewareFor`). `AIFinish` has only `finishReason` and `usage`; `AIStreamChunk extends Partial<AIFinish> { type: string }`. `wrapGenerate` passes `result` to `recordCall`; `wrapStream` reads the source in `pull`, keeps the `finish` chunk, and on settle calls `recordCall` or, without a finish, `recordFailure`.

**Tests**: `__tests__/ai/middleware.test.ts` uses `MockLanguageModelV4` from `ai/test`, a `capturingPlugin()` that collects `context.ai` per line, and `mockLog()` for direct `wrapStream` tests. The API snapshots in `__tests__/api/__snapshots__/` list export names only; adding a field to `AIMetrics` changes no export, so they do not change.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install` | exit 0 |
| AI tests | `cd packages/logixlysia && bun test __tests__/ai` | all pass |
| API snapshots | `cd packages/logixlysia && bun test __tests__/api` | pass, no snapshot change |
| Everything | `bun run check` (repo root) | exit 0 |

## Scope

**In scope**: `packages/logixlysia/src/ai.ts` (metrics, aggregation, middleware types and recording only), `packages/logixlysia/__tests__/ai/middleware.test.ts`, `apps/docs/content/integrations/ai.mdx`, `.changeset/ai-tool-calls.md`.

**Out of scope**:

- The price table (`checkPrice`, `checkedPrices`, `checkPrices`, `callCost`): plan 280 changes it.
- Tool execution duration and errors. They happen in the SDK's tool loop, outside the model call, so the middleware cannot see them. A follow-up could add a helper for `generateText`'s tool execution callbacks (`OnToolExecutionStartCallback`, `OnToolExecutionEndCallback` are exported by `ai` 7).
- Tool inputs, outputs and call ids: never recorded.
- A `steps` field: `calls` already counts it.

## Git workflow

- Branch `improve/p19-273-ai-lines-carry-tool-calls-and-steps` from `origin/main`.
- Commits like `feat(ai): record the tools a model call asked for` and `docs(ai): document toolCalls`.

## Steps

### Step 1: Add `toolCalls` to the metrics and its aggregation

In `src/ai.ts`: add `toolCalls?: string[]` to `AIMetrics` with a doc comment (names of the tools the model asked to call, one per call, in order; never their inputs). Add a third rule, `'append'`, to `COMBINE` and give `toolCalls` that rule. Widen `Totals` to `Map<string, number | string | string[]>`. In `foldMetrics`, for `'append'` keep only string entries of an array value, skip an empty result, and store `[...previous, ...names]` (a new array). Other rules are unchanged.

**Verify**: `cd packages/logixlysia && bun test __tests__/ai` → all pass.

### Step 2: Read tool calls from generate and stream results

Add `toolName?: unknown` to `AIStreamChunk` and an optional `content?: readonly AIStreamChunk[]` to the generate result constraint (so `LanguageModelMiddleware` still fits; the existing "fits LanguageModelMiddleware" test checks it). Add a helper that returns the `toolName` of a part whose `type` is `'tool-call'` and whose `toolName` is a string. `recordCall` takes the call's tool names and records them as `toolCalls` when there is at least one. `wrapGenerate` collects them from `result.content`; `wrapStream` collects them in `pull` and passes them on settle, to `recordCall` and to `recordFailure` (a stream that fails after a tool call still asked for it, and `streamText` runs a tool as soon as its part arrives).

**Verify**: `cd packages/logixlysia && bunx tsc --noEmit -p .` (or `bun run check`'s typecheck) → no errors.

### Step 3: Tests

In `__tests__/ai/middleware.test.ts`:

- `generateText` with two tools and `stopWhen: stepCountIs(3)`: the mock's first call returns two `tool-call` parts, the second returns text. The line has `calls: 2` and `toolCalls: ['weather', 'search']`, and the tool input value appears nowhere in the line.
- `streamText` in a generator route with the same two-step shape: the line has `calls: 2` and the tool name.
- A stream with a `tool-input-start` and a `tool-call` for one tool records the name once.
- A stream that fails after a `tool-call` part records `errors: 1` and the name.
- A call with no tool calls has no `toolCalls` key.
- `mergeAIMetrics` appends `toolCalls` across merges and drops non-string entries.

**Verify**: each new test fails on `origin/main` (no `toolCalls`) and passes on the branch.

### Step 4: Snapshots, docs, changeset

Run the API tests; they must pass with no snapshot change. In `ai.mdx`, add a `toolCalls` row, say that each step of a tool loop is one call in `calls`, that `toolCalls` is appended across calls, and that tool inputs, outputs and execution time are not recorded. Changeset `'logixlysia': minor`. Docs code blocks are typechecked (`apps/docs/scripts/typecheck-snippets.ts`), so the example must define its tools (`tool` and `jsonSchema` from `ai`).

**Verify**: `bun run check` → exit 0.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] New tests in `__tests__/ai/middleware.test.ts` pass and fail on `origin/main`
- [ ] `git diff --stat origin/main...HEAD` lists only the in-scope files
- [ ] `grep -n "toolCalls" apps/docs/content/integrations/ai.mdx` finds the new row

## STOP conditions

- `LanguageModelMiddleware` no longer accepts `aiMiddleware(log)` after the type change and an optional field cannot fix it.
- The SDK does not run a tool loop step as a separate `doGenerate`/`doStream` call (then `calls` does not count steps and the docs claim is wrong).
- An API snapshot changes.
