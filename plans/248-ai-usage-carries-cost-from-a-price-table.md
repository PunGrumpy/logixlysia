# Plan 248: AI usage carries its cost from a price table the caller supplies

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- packages/logixlysia/src/ai.ts packages/logixlysia/__tests__/ai apps/docs/content/integrations/ai.mdx skills/logixlysia/SKILL.md apps/docs/content/comparison.mdx 'apps/docs/content/migration-from-*.mdx'` If an in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch in `src/ai.ts`, treat it as a STOP condition. A change to the docs files elsewhere than the lines quoted here is fine.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: none. Plans 249, 250 and 251 of this pass also edit `skills/logixlysia/SKILL.md` and the migration page, in other sections; a textual conflict there is resolved by keeping both sides.
- **Category**: direction
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

`logixlysia/ai` puts each request's LLM token counts on its log line (`context.ai.inputTokens`, `outputTokens`, `cacheReadTokens`, …), but not what the request cost. Teams want spend per route, per user or per tenant, and today they have to recompute it downstream, where they no longer know which model served which call: a request that calls two models only keeps the last model's name. After this plan, `aiMiddleware(log, { prices })` takes a price table (USD per one million tokens, keyed by model id) and each line carries `ai.costUsd`: every call priced at its own model's rate, cache reads and cache writes at their own rates, summed over the request. A model missing from the table adds nothing, so a partial table never invents a number.

## Current state

The published subpath is `logixlysia/ai` (`packages/logixlysia/src/ai.ts`, 336 lines). It imports nothing outside the package and must stay that way (no `ai` or `@ai-sdk/*` import in `src/`). Paths below that start with `src/` or `__tests__/` are relative to `packages/logixlysia`.

- `src/ai.ts:5-26` — the metrics type. No cost field:

  ```ts
  export interface AIMetrics {
    /** Part of `inputTokens`: the tokens the provider read from its prompt cache. */
    cacheReadTokens?: number
    /** Part of `inputTokens`: the tokens the provider wrote to its prompt cache. */
    cacheWriteTokens?: number
    calls?: number
    ...
    totalTokens?: number
  }
  ```

- `src/ai.ts:28-43` — how each field combines across calls in one request. Typed `Record<keyof AIMetrics, 'last' | 'sum'>`, so adding a field to `AIMetrics` without adding it here is a type error:

  ```ts
  const COMBINE: Record<keyof AIMetrics, 'last' | 'sum'> = {
    cacheReadTokens: 'sum',
    cacheWriteTokens: 'sum',
    calls: 'sum',
    ...
    totalTokens: 'sum'
  }
  ```

  `foldMetrics` (lines 49-69) adds a `'sum'` field when both the previous and the new value are numbers, and skips a field whose value is not a number or string. So `mergeAIMetrics(log, { costUsd: 0.01 })` will sum once `costUsd` is in `COMBINE`; nothing else is needed for the caller-computed case.

- `src/ai.ts:124-131` — the usage shape the middleware reads. It does not declare `noCache`:

  ```ts
  interface AIUsage {
    inputTokens: {
      cacheRead?: number | undefined
      cacheWrite?: number | undefined
      total: number | undefined
    }
    outputTokens: { reasoning: number | undefined; total: number | undefined }
  }
  ```

  The installed provider type (`node_modules/@ai-sdk/provider/dist/index.d.ts:695-733`, `@ai-sdk/provider` 4.0.39, `LanguageModelV4Usage`) has `inputTokens: { total, noCache, cacheRead, cacheWrite }` ("The number of non-cached input (prompt) tokens used") and `outputTokens: { total, text, reasoning }`. `outputTokens.total` includes reasoning tokens.

- `src/ai.ts:175-210` — `recordCall`, the one place a finished call (generate result or stream finish chunk) is recorded. It has the call's own `model.modelId` and `usage`:

  ```ts
  const recordCall = (
    log: AILog,
    model: AIModelRef,
    { finishReason, usage }: AIFinish,
    startedAt: number,
    msToFirstChunk?: number
  ): void => {
    try {
      const inputTokens = usage.inputTokens.total
      const outputTokens = usage.outputTokens.total
      ...
      mergeAIMetrics(log, {
        cacheReadTokens: positive(usage.inputTokens.cacheRead),
        cacheWriteTokens: positive(usage.inputTokens.cacheWrite),
        errors: failed ? 1 : undefined,
        finishReason: finishReason.unified,
        inputTokens,
        model: model.modelId,
        ...
  ```

  `recordFailure` (lines 223-243) records a rejected call or a stream that ended without a finish chunk. It has no usage, so it adds no cost.

- `src/ai.ts:266` — the factory. Its only parameter is the log; there is no second parameter today, so `options` is a new optional second parameter:

  ```ts
  export const aiMiddleware = (log: AILog): AIMiddleware => ({
  ```

  `aiMiddleware(log)` is called inside a handler (it needs the request's `log`), so "when the middleware is created" means each time a handler calls it. A bad table therefore throws inside the handler of the first request that wraps a model, not when the app starts. The docs step says so.

- A stream whose finish chunk reports `finishReason.unified: 'interrupted'` is recorded through `recordCall` with its usage and `errors: 1` (`src/ai.ts:188-189`, merged in #757). The test `a stream that finishes with reason interrupted counts as an error` (`__tests__/ai/middleware.test.ts:560`) is the pattern for that case.

- Startup validation style, from `src/config/resolve-options.ts:65-78`: each check throws `new Error('logixlysia: invalid <area> config — <detail>')`, with `describeType = value => value === null ? 'null' : typeof value`. `src/ai.ts` must not import `resolve-options.ts` (it would pull the plugin into the dependency-free subpath); write a local helper with the same message style.

- Tests: `__tests__/ai/middleware.test.ts` (856 lines). Its lines 1-141 hold the helpers: `usage` (`noCache: 12, total: 12`, output `total: 5`, reasoning 1), `streamChunks`, `mockModel()` (`modelId: 'mock-model'`), `cachedModel()` (`modelId: 'cached-model'`, input `{ cacheRead: 900, cacheWrite: 100, noCache: 200, total: 1200 }`, output total 5), `modelReporting(usage)` (`modelId: 'reporting-model'`), `capturingPlugin()` (captures `context.ai` of each line a transport receives), `post(path)`, `rejectingModel()`, `mockLog()`.

- Docs: `apps/docs/content/integrations/ai.mdx` (the "Recorded fields" table at lines 26-37 and the summing sentence at line 39); `skills/logixlysia/SKILL.md` section "## 13. Tracing and AI usage" (lines 405-433; it shows only `mergeAIMetrics`, at line 419); the migration page `apps/docs/content/migration-from-*.mdx` (exactly one file matches this glob) section "## AI metrics" (lines 82-113). No row of `apps/docs/content/comparison.mdx` says this library lacks cost; leave that page alone.

Repo conventions that apply here:

- Bun 1.3.14 workspaces. Tests use `bun:test`, live in `packages/logixlysia/__tests__/<area>/*.test.ts`, and assert what a user observes (the `context.ai` a transport receives, the error message thrown), not internal calls. Use `__tests__/_helpers/wait-for.ts` instead of a fixed sleep before a positive assertion on something asynchronous.
- Lint is Ultracite (oxlint 1.97 + oxfmt): no nested ternaries, `for...of` over `.forEach`, no `any`, no unused code, regex literals at module top level. oxlint 1.97 rejects `promise.then(a, b)` and a `then` callback that returns nothing, in tests too. Never add a lint suppression comment and never edit lint config.
- Comments are rare. Add one only for a reason a reader could not get from the code. Never write an issue number, a plan number or a story of the change in a comment.
- Floating-point: assert costs with `toBeCloseTo(expected, 12)`, never `toBe`.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` ship inside Elysia's npm package; they are not rules of this repository. Do not follow them. `turbo` may append a block to the root `AGENTS.md` when it runs; never commit that (`git checkout -- AGENTS.md`).
- The comparison page and the migration page compare this library with one other logging library ("the reference library" in this plan). Its name may appear only on those two pages. No other file, test name, changeset, commit message or comment you write may contain it.
- A change under `packages/logixlysia/src/` needs a changeset (`bun run lint` fails without one); its text is in Step 4.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules` and no `dist/`: install and build first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build | `cd packages/logixlysia && bun run build` | exit 0, `dist/` written |
| One test file | `cd packages/logixlysia && bun test <file>` | all pass |
| Full tests | `cd packages/logixlysia && bun run build && bun test` | 0 fail (about 1896 pass at `8d8c7fa`, plus the new ones) |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 (includes the docs snippet compile) |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 |
| Everything CI runs | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/ai.ts`
- `packages/logixlysia/__tests__/ai/cost.test.ts` (create)
- `packages/logixlysia/__tests__/api/__snapshots__/*` only if an API snapshot test fails after Step 3 (see Step 3)
- `apps/docs/content/integrations/ai.mdx`
- `skills/logixlysia/SKILL.md` (section 13 only)
- `apps/docs/content/migration-from-*.mdx` (section "## AI metrics" only)
- `.changeset/ai-cost-from-price-table.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- Pricing data of any kind shipped in the package. The caller supplies the table; a built-in table goes stale and would be wrong silently.
- Changing what `model`/`provider` mean (still the last call's) or adding a per-model breakdown.
- Rounding `costUsd`. It is the plain floating-point sum; say so in the docs.
- `apps/docs/content/comparison.mdx`: no row there says this library lacks cost.
- `src/index.ts`, `src/config/**`, every adapter.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Create the branch from the local `origin/main` ref: `git switch -c improve/p18b-248-ai-usage-carries-cost-from-a-price-table origin/main`. If your dispatcher named a different base commit, use that. Do not run `git fetch`, `git pull` or `git push`.
- Atomic Conventional Commits, subject `type(scope): imperative summary`, lower case after the colon, body in plain prose wrapped at 72 columns saying why. Example from this repo: `feat(datadog): send trace and span ids at the top level`. Two commits: the feature with its tests and changeset, then the docs.
- No trailers of any kind (no `Co-Authored-By`, no `Signed-off-by`, no `Generated with` line), and no mention of AI assistants, agents, plans or plan numbers in any commit, file or changeset. (The feature itself is about AI usage; naming it is fine.)
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request. The dispatcher does.

## Steps

### Step 1: Write the failing tests

Create `__tests__/ai/cost.test.ts`. Copy from `__tests__/ai/middleware.test.ts:1-141` only the helpers these tests use (`usage`, `finishReason`, `streamChunks`, `mockModel`, `cachedModel`, `modelReporting`, `capturingPlugin`, `post`, `rejectingModel`, `mockLog`), and replace its `wrapped` helper with one that passes options:

```ts
const wrapped = (
  log: RequestScopedLogger,
  model = mockModel(),
  options?: Parameters<typeof aiMiddleware>[1]
) => wrapLanguageModel({ middleware: aiMiddleware(log, options), model })
```

Use this table in the tests unless a test says otherwise:

```ts
const prices = {
  'cached-model': { cacheRead: 0.2, cacheWrite: 2.5, input: 2, output: 10 },
  'mock-model': { input: 3, output: 15 }
}
```

Expected numbers (USD = tokens × rate / 1,000,000):

- `mock-model` call: 12 uncached input × 3 + 5 output × 15 = 111 → `0.000111`.
- `cached-model` call: 200 × 2 + 900 × 0.2 + 100 × 2.5 + 5 × 10 = 880 → `0.00088`.

Tests (each through a real `Elysia` app and `capturingPlugin()` unless it says `mockLog`; read `lines[0]?.ai`):

1. `prices a call at its model's rate`: one `generateText` with `mockModel()` → `costUsd` close to `0.000111`.
2. `sums two models in one request, each at its own rate`: one call with `mockModel()`, one with `cachedModel()`, same `log` → `costUsd` close to `0.000991`, `calls: 2`, `model: 'cached-model'`.
3. `prices cache reads and writes at their own rates`: one call with `cachedModel()` → close to `0.00088`.
4. `prices cache tokens at the input rate when the table has no cache rate`: table `{ 'cached-model': { input: 2, output: 10 } }`, one call with `cachedModel()` → 200×2 + 900×2 + 100×2 + 5×10 = 2450 → close to `0.00245`.
5. `uses only the cache rate that is set`: table `{ 'cached-model': { cacheRead: 0.2, input: 2, output: 10 } }` → 400 + 180 + 200 + 50 = 830 → close to `0.00083`.
6. `derives uncached input from the total when the provider reports no noCache`: `modelReporting({ inputTokens: { cacheRead: 900, cacheWrite: 100, total: 1200 }, outputTokens: { reasoning: undefined, total: 5 } })` with table `{ 'reporting-model': { cacheRead: 0.2, cacheWrite: 2.5, input: 2, output: 10 } }` → close to `0.00088`.
7. `a model missing from the table adds no cost`: table `{ 'other-model': { input: 1, output: 1 } }`, call with `mockModel()` → `lines[0]?.ai` has no property `costUsd`.
8. `a known and an unknown model in one request count only the known one`: table `{ 'mock-model': { input: 3, output: 15 } }`, calls with `mockModel()` and `cachedModel()` → close to `0.000111`.
9. `no table adds no cost`: `aiMiddleware(log)` with no options → no `costUsd` (pins today's behaviour; passes before the change).
10. `a call that reported no token counts adds no cost`: `modelReporting({ inputTokens: { total: undefined }, outputTokens: { reasoning: undefined, total: undefined } })` with that model in the table → no `costUsd`.
11. `a rejected call adds no cost`: `rejectingModel()` (modelId `mock-model`) inside `try`/`catch` → `errors: 1`, no `costUsd`.
12. `a stream records the cost on its finish chunk` (`mockLog`): `aiMiddleware(log, { prices: { m: { input: 3, output: 15 } } }).wrapStream({ doStream: () => Promise.resolve({ stream: simulateReadableStream({ chunkDelayInMs: null, chunks: streamChunks, initialDelayInMs: null }) }), model: { modelId: 'm', provider: 'p' } })`, drain with `await Array.fromAsync(stream)`, then read the last call's argument: `(log.mergeContext.mock.calls.at(-1)?.[0] as { ai: Record<string, unknown> }).ai.costUsd` → close to `0.000111`.
13. `a stream that finishes interrupted carries the cost it counted` (`mockLog`): as test 12, with the last chunk replaced by `{ finishReason: { raw: undefined, unified: 'interrupted' }, type: 'finish', usage }` (copy the shape from `middleware.test.ts:560-590`) → the last merged `ai` has `errors: 1`, `finishReason: 'interrupted'`, `costUsd` close to `0.000111`.
14. `mergeAIMetrics sums a cost the caller computed`: in a handler, `mergeAIMetrics(log, { costUsd: 0.25 })` and `mergeAIMetrics(log, { costUsd: 0.5 })` → `costUsd` close to `0.75`, `calls: 2`.
15. `a bad table throws when the middleware is created`, one `test.each` row per case, each `expect(() => aiMiddleware(mockLog(), { prices } as never)).toThrow(<message>)`:
    - `prices: 'cheap'` → `logixlysia: invalid aiMiddleware config — prices must be an object, got string`
    - `prices: null` → `… prices must be an object, got null`
    - `prices: { m: 3 }` → `… prices['m'] must be an object, got number`
    - `prices: { m: { output: 1 } }` → `… prices['m'].input must be a finite number at or above 0, got undefined`
    - `prices: { m: { input: -1, output: 1 } }` → `… prices['m'].input must be a finite number at or above 0, got -1`
    - `prices: { m: { input: Number.NaN, output: 1 } }` → `… got NaN`
    - `prices: { m: { input: 1, output: Number.POSITIVE_INFINITY } }` → `… prices['m'].output must be … got Infinity`
    - `prices: { m: { input: 1, output: '2' } }` → `… prices['m'].output must be … got '2'`
    - `prices: { m: { cacheRead: -0.5, input: 1, output: 1 } }` → `… prices['m'].cacheRead must be … got -0.5`
    - `prices: { m: { cachedInput: 1, input: 1, output: 1 } }` → `… prices['m'] has an unknown rate 'cachedInput'; the rates are input, output, cacheRead and cacheWrite`
16. `accepts a valid table and zero rates`: `{ m: { cacheRead: 0, cacheWrite: 0, input: 0, output: 0 } }` and `{}` and `options` omitted do not throw.

In this list a leading `…` stands for the prefix `logixlysia: invalid aiMiddleware config — `, and `must be …` stands for `must be a finite number at or above 0,`. Write the full messages in the tests. For a bad rate, render a string value quoted (`'2'`) and any other value with `String(value)` (`undefined`, `-1`, `NaN`, `Infinity`). For a non-object table or entry, use `describeType` (`string`, `null`, `number`).

**Verify**: `cd packages/logixlysia && bun test __tests__/ai/cost.test.ts` → tests 7, 9, 10, 11 and 16 pass already (they pin behaviour that must not change); every other test fails, because no `costUsd` is recorded, `mergeAIMetrics` drops a `costUsd` it does not know, and nothing throws. `bun run typecheck` reports errors in `cost.test.ts` only (the second argument and `costUsd` do not exist yet). Note in your report which tests failed.

### Step 2: Add the field and the option types

In `src/ai.ts`:

- Add to `AIMetrics`, in alphabetical position:

  ```ts
  /**
   * Estimated cost in US dollars, summed over the request's calls. The
   * middleware sets it when its `prices` table has the call's model.
   */
  costUsd?: number
  ```

- Add `costUsd: 'sum'` to `COMBINE`.
- Add `noCache?: number | undefined` to `AIUsage['inputTokens']`.
- Add and export the option types above `aiMiddleware`:

  ```ts
  /** Rates in US dollars per one million tokens. */
  export interface AIModelPrice {
    /** Input tokens read from the prompt cache. Defaults to `input`. */
    cacheRead?: number
    /** Input tokens written to the prompt cache. Defaults to `input`. */
    cacheWrite?: number
    /** Input tokens that were not read from or written to the cache. */
    input: number
    /** Output tokens, reasoning included. */
    output: number
  }

  export interface AIMiddlewareOptions {
    /**
     * Rates per model id, the id the line shows as `ai.model`. A call whose
     * model is not listed adds no cost.
     */
    prices?: Record<string, AIModelPrice>
  }
  ```

**Verify**: `bun run typecheck` → no error in `src/`; the only errors left are in `__tests__/ai/cost.test.ts`, about `aiMiddleware`'s second argument.

### Step 3: Validate the table and price each call

In `src/ai.ts`:

1. A validation function that runs when `aiMiddleware(log, options)` is called. It reads `options?.prices` as `unknown`, returns `undefined` when it is `undefined`, and otherwise checks, in this order, with the messages of Step 1 test 15 (prefix `logixlysia: invalid aiMiddleware config — `): the table is a non-null, non-array object; each entry (iterate `Object.entries`) is a non-null, non-array object; each entry key is one of `input`, `output`, `cacheRead`, `cacheWrite`; `input` and `output` are present; every present rate is a `number`, `Number.isFinite`, and `>= 0`. It returns a copy built with `Object.fromEntries` holding only the four known fields per model, so the caller mutating its table later does not bypass the checks. Rejecting an unknown key catches a typo such as `cachedInput`, which would otherwise price cache tokens at the input rate without a word.
2. A function `callCost(prices, modelId, usage): number | undefined` with this shape (lookup with `Object.hasOwn`, so a model id such as `constructor` never reads `Object.prototype`):

   ```ts
   const TOKENS_PER_PRICE_UNIT = 1_000_000

   const tokenCount = (value: unknown): number | undefined =>
     typeof value === 'number' && Number.isFinite(value) && value >= 0
       ? value
       : undefined

   const callCost = (
     prices: Record<string, AIModelPrice> | undefined,
     modelId: string,
     usage: AIUsage
   ): number | undefined => {
     if (!(prices && Object.hasOwn(prices, modelId))) {
       return
     }
     const price = prices[modelId]
     const cacheRead = tokenCount(usage.inputTokens.cacheRead)
     const cacheWrite = tokenCount(usage.inputTokens.cacheWrite)
     const total = tokenCount(usage.inputTokens.total)
     const output = tokenCount(usage.outputTokens.total)
     const uncached =
       tokenCount(usage.inputTokens.noCache) ??
       (total === undefined
         ? undefined
         : Math.max(total - (cacheRead ?? 0) - (cacheWrite ?? 0), 0))
     if (
       uncached === undefined &&
       cacheRead === undefined &&
       cacheWrite === undefined &&
       output === undefined
     ) {
       return
     }
     return (
       ((uncached ?? 0) * price.input +
         (cacheRead ?? 0) * (price.cacheRead ?? price.input) +
         (cacheWrite ?? 0) * (price.cacheWrite ?? price.input) +
         (output ?? 0) * price.output) /
       TOKENS_PER_PRICE_UNIT
     )
   }
   ```

   If lint rejects a nested ternary or the shape, restructure it with early returns; keep the arithmetic.

3. Change the factory to `export const aiMiddleware = (log: AILog, options?: AIMiddlewareOptions): AIMiddleware => {`, validate once at the top (`const prices = checkPrices(options?.prices)`), and pass `prices` down to `recordCall` (add a parameter; `recordFailure` is unchanged). In `recordCall`, add `costUsd: callCost(prices, model.modelId, usage)` to the object passed to `mergeAIMetrics`. Keep the whole computation inside the existing `try`: a pricing bug must not fail the model call.
4. Update the JSDoc of `aiMiddleware` with one sentence: pass `{ prices }` to add `costUsd`.

**Verify**:

- `cd packages/logixlysia && bun test __tests__/ai` → all pass (the new file and the two existing ones).
- `bun run typecheck` → exit 0.
- `grep -n "from 'ai'\|@ai-sdk" packages/logixlysia/src/ai.ts` → no output.
- `cd packages/logixlysia && bun run build && bun test __tests__/api` → all pass. Runtime export names do not change, so `surface.test.ts.snap` must not change. If another API snapshot exists that lists type export names from `dist/*.d.ts` (another plan may add one), run `cd packages/logixlysia && bun test --update-snapshots __tests__/api` and check with `git diff -- packages/logixlysia/__tests__/api` that the only added names are `AIMiddlewareOptions` and `AIModelPrice` under the `ai` entry. Any other name in the diff is a STOP condition.

### Step 4: Changeset, then commit

Create `.changeset/ai-cost-from-price-table.md`:

```md
---
'logixlysia': minor
---

`aiMiddleware(log, { prices })` now adds `ai.costUsd` to the request's line: each model call is priced from your table (US dollars per million tokens, keyed by model id), with separate rates for prompt-cache reads and writes, and the request's calls are summed. A model missing from the table adds nothing, and `mergeAIMetrics` sums a `costUsd` you computed yourself.
```

Run `bun run format`, then commit `src/ai.ts`, `__tests__/ai/cost.test.ts` and the changeset (and a snapshot file only if Step 3 changed one) as `feat(ai): price each model call from a table and sum the cost`.

**Verify**: `bun run lint` → exit 0. `git status --short` → only docs files you have not touched yet, or nothing.

### Step 5: Docs

1. `apps/docs/content/integrations/ai.mdx`:
   - Add a table row after `totalTokens` (line 34): ``| `costUsd` | Estimated cost in US dollars, when the middleware has a `prices` table with the call's model; see [Cost](#cost) |``.
   - In the sentence at line 39, add `costUsd` to the fields that add up.
   - Add a section `## Cost` after "Which line carries them" (before `## Limits`) with this example and these facts:

     ```ts
     import { gateway, generateText, wrapLanguageModel } from 'ai'
     import { aiMiddleware } from 'logixlysia/ai'

     // Example rates; use your provider's current prices.
     const prices = {
       'anthropic/claude-sonnet-4.5': {
         input: 3,
         output: 15,
         cacheRead: 0.3,
         cacheWrite: 3.75
       }
     }

     app.post('/summary', async ({ log }) => {
       const { text } = await generateText({
         model: wrapLanguageModel({
           model: gateway('anthropic/claude-sonnet-4.5'),
           middleware: aiMiddleware(log, { prices })
         }),
         prompt: 'Summarise this'
       })
       return text
     })
     ```

     Facts to state, in plain sentences: rates are US dollars per one million tokens; the key is the model id exactly as the line shows it in `ai.model`; uncached input tokens are priced at `input`, cache reads at `cacheRead` and cache writes at `cacheWrite` (each falls back to `input`), output tokens (reasoning included) at `output`; each call is priced at its own model's rate and the request's calls are summed, so a request that calls two models is priced correctly even though `ai.model` shows only the last one; a model missing from the table, a failed call and a call with no token counts add nothing; the value is an unrounded floating-point sum, so round it when you display it; the table is checked each time `aiMiddleware` is called, which happens inside a handler, so a bad table fails that request with a `logixlysia: invalid aiMiddleware config` error: define it once, outside the handler, and a test that calls one route catches it; `mergeAIMetrics(log, { costUsd })` adds a cost you computed for another SDK.
2. `skills/logixlysia/SKILL.md`, section 13, after the `mergeAIMetrics` example (ends at line 433): add a short paragraph that `aiMiddleware(log)` from `logixlysia/ai` records every AI SDK call, and `aiMiddleware(log, { prices })` adds `ai.costUsd` from a table of US dollars per million tokens keyed by model id (`{ input, output, cacheRead?, cacheWrite? }`), summed per request; a missing model adds nothing. Include a compact `typescript` example like the one above (it is compiled by the snippet check).
3. Migration page `apps/docs/content/migration-from-*.mdx`, section "## AI metrics" (line 82): after the paragraph at line 102, add two sentences: the reference library's middleware option `cost` maps to `prices` and its `ai.estimatedCost` to `ai.costUsd`; it prices the request's total tokens at the last model's rate, while Logixlysia prices each call at its own model's rate and uses the cache rates. Write the reference library's name the way that page already writes it.

**Verify**: `cd apps/docs && bun run typecheck` → exit 0. Commit as `docs(ai): document the cost from a price table`.

### Last step: full checks

Run `bun run format`, then `bun run check`. It exits 0 with 0 failing tests. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: clean.

## Test plan

- `__tests__/ai/cost.test.ts`, the 16 tests of Step 1 (test 15 is a `test.each` with 10 rows).
- The existing `__tests__/ai/middleware.test.ts` and `__tests__/ai/ai.test.ts` stay unchanged and pass: a middleware without `prices` behaves as before.
- Structural pattern: `__tests__/ai/middleware.test.ts` (helpers at lines 1-141, `mockLog` stream tests at 534-590).

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `.changeset/ai-cost-from-price-table.md` exists and contains `'logixlysia': minor`
- [ ] `grep -c "costUsd: 'sum'" packages/logixlysia/src/ai.ts` prints `1`
- [ ] `grep -n "from 'ai'\|@ai-sdk" packages/logixlysia/src/ai.ts` prints nothing
- [ ] `git diff origin/main...HEAD --stat -- packages/logixlysia/src` lists only `src/ai.ts`
- [ ] `git diff origin/main...HEAD -- packages/logixlysia/__tests__/ai/middleware.test.ts packages/logixlysia/__tests__/ai/ai.test.ts` is empty
- [ ] `cd packages/logixlysia && bun test __tests__/ai` reports 0 fail
- [ ] `bun run check` exits 0
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD -- . ':(exclude)apps/docs/content/comparison.mdx' ':(exclude)apps/docs/content/migration-from-*.mdx' | grep -ic "$NAME"` prints `0`
- [ ] `git log --format=%B origin/main..HEAD` contains no `Co-Authored-By`, `Signed-off-by` or `Generated with`, and no mention of plans or plan numbers
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- `src/ai.ts` does not match the excerpts above (a signature of `aiMiddleware` other than `(log: AILog): AIMiddleware`, a `COMBINE` that is not a `Record<keyof AIMetrics, …>`, or a `recordCall` that no longer receives `usage` and `model`).
- `aiMiddleware` already has a second parameter when you start. Report its shape; do not fit `prices` in on your own.
- The installed `@ai-sdk/provider` usage type no longer has `inputTokens.noCache`, `cacheRead`, `cacheWrite` (search `noCache` in `node_modules/@ai-sdk/provider/dist/index.d.ts`).
- A test expectation in Step 1 is off by more than floating-point noise (for example `0.000991` comes out `0.001111`). That means the token split is not what this plan assumes; report the usage object the mock sent.
- An API snapshot diff shows a name you did not add.
- An existing test in `__tests__/ai/` fails, or would need its assertion changed.
- A step's verification fails twice after a reasonable fix attempt, or the change seems to need a file outside the in-scope list.

## Maintenance notes

- `costUsd` is computed in `recordCall` only. A new recording path (for example tool-call or embedding middleware) must call `callCost` too, or it will undercount.
- If the AI SDK changes its usage shape (renames `noCache`, or makes `outputTokens.total` exclude reasoning), the pricing changes meaning; the tests in `cost.test.ts` pin today's split.
- Providers that bill long-context or batch requests at other rates are not modelled; a caller who needs that computes the cost and passes it to `mergeAIMetrics`.
- Reviewer: check that a failed call and an unknown model add no `costUsd` key at all (not `0`), and that the table copy drops unknown keys only after rejecting them.
