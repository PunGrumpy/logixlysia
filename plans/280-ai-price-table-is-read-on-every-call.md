# Plan 280: `aiMiddleware` checks and reads the price table each time it is called

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/ai.ts packages/logixlysia/__tests__/ai/cost.test.ts apps/docs/content/integrations/ai.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

`aiMiddleware(log, { prices })` validates the price table and keeps the validated copy in a module-level `WeakMap` keyed by the table object. Every later call with the same object gets the first copy back. A team that keeps one table object and updates a rate in place (from a config reload, or a feature flag) keeps being billed at the old rate in `ai.costUsd`, with no error. A rate changed to `-5` or an entry changed to `'bad'` is never checked either. The docs say the opposite: "The table is checked each time `aiMiddleware` is called" (`apps/docs/content/integrations/ai.mdx:95`).

The cache saves almost nothing: `aiMiddleware` runs once per request that wraps a model, and checking a table is a loop over a handful of entries and four rate names. It came in with the feature (commit `e13b080`, #806) with no measurement; the plan that specified the feature did not ask for it. After this plan, each `aiMiddleware` call checks the table and prices with what the table holds at that moment, which is what the docs promise.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**The cache.** `src/ai.ts:346-373`:

```ts
// The middleware is created once per request with the same table, so a table
// is checked the first time it is seen.
const checkedPrices = new WeakMap<object, Record<string, AIModelPrice>>()

const checkPrices = (
  prices: unknown
): Record<string, AIModelPrice> | undefined => {
  if (prices === undefined) {
    return
  }
  if (!isPlainRecord(prices)) {
    return invalidAIConfig(
      `prices must be an object, got ${describeType(prices)}`
    )
  }
  const known = checkedPrices.get(prices)
  if (known) {
    return known
  }
  const checked = Object.fromEntries(
    Object.entries(prices).map(([modelId, entry]) => [
      modelId,
      checkPrice(modelId, entry)
    ])
  )
  checkedPrices.set(prices, checked)
  return checked
}
```

`checkPrice` (`src/ai.ts:315-344`) returns a fresh `AIModelPrice` object holding only the known rates, so the middleware holds a copy: a change to the table after `aiMiddleware` returns does not reach a middleware already created. That part stays.

**The only caller.** `src/ai.ts:512-515`:

```ts
export const aiMiddleware = (
  log: AILog,
  options?: AIMiddlewareOptions
): AIMiddleware => middlewareFor(log, checkPrices(options?.prices))
```

**Reproduction** (probe at planning time, `1f3f0d3`): one table object `{ m: { input: 3, output: 15 } }`, a mock model that reports 1,000,000 uncached input tokens, `aiMiddleware(log, { prices })` called once per run:

| Run | Change before the run | `ai.costUsd` today | After this plan |
| --- | --- | --- | --- |
| 1 | none | `3` | `3` |
| 2 | `prices.m.input = 10` | `3` | `10` |
| 3 | `prices.m.input = -5` | `3`, no error | throws `prices['m'].input must be a finite number at or above 0, got -5` |

**The docs sentence that is already right after this plan.** `apps/docs/content/integrations/ai.mdx:95`:

> The table is checked each time `aiMiddleware` is called, which happens inside a handler, so a bad table fails that request with a `logixlysia: invalid aiMiddleware config` error. Define the table once, outside the handler; a test that calls one route that uses it catches a mistake.

No docs change is needed; the code now matches this sentence.

**Tests.** `__tests__/ai/cost.test.ts` holds the cost tests. Its helpers (lines 1-157) include `mockModel()` (model id `mock-model`, 12 uncached input tokens and 5 output tokens per call), `mockLog()` (`{ info: mock(), mergeContext: mock(), warn: mock() }`), `callWith(log, model, table)` (runs `generateText` with `aiMiddleware(log, { prices: table })`), `lineAfter(handle)` (runs one request through the plugin and returns the line's `ai` object) and `lastMergedAI(log)` (the last `ai` object merged into a `mockLog`). The table checks are in `describe('aiMiddleware price table checks')` (lines 357-428): a `test.each` named `'a bad table throws when the middleware is created: %s'`, then `'accepts a valid table and zero rates'`.

Repo conventions that apply here:

- Tests use `bun:test`. Assert what a user observes: `ai.costUsd` on the line, or the error `aiMiddleware` throws.
- Lint is Ultracite (oxlint + oxfmt). oxlint rejects `.then(a, b)` and a `.then` callback that returns nothing, in tests too: use `async`/`await`. Lint rules are never disabled and the lint config is never edited to pass. Comments only for a non-obvious why; never an issue number, plan number or change story in a comment.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` ship inside Elysia's npm package and are not rules of this repository. `turbo` may append a block to the root `AGENTS.md` when it runs; never commit that change (`git checkout -- AGENTS.md`).
- A name of another logging library must not appear in code, tests, changesets or commit messages.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/ai/cost.test.ts` | all pass |
| AI tests | `cd packages/logixlysia && bun test __tests__/ai` | 0 fail |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 (lint with the changeset check, typecheck, build, tests with coverage) |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/ai.ts` (`checkedPrices` and `checkPrices` only)
- `packages/logixlysia/__tests__/ai/cost.test.ts` (two new tests)
- `.changeset/ai-prices-checked-each-call.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `checkPrice`, `callCost` and the pricing arithmetic.
- Re-reading the table during a request, after `aiMiddleware` returned. The middleware keeps the copy it was created with; only the next `aiMiddleware` call sees a change.
- `apps/docs/content/integrations/ai.mdx`: its sentence is already what this plan makes true.
- `skills/logixlysia/SKILL.md`, the comparison and migration pages, `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, lint config.

## Git workflow

- Branch `improve/p19b-280-ai-prices-each-call` from `origin/main` (`git switch -c improve/p19b-280-ai-prices-each-call origin/main`). If your dispatcher already created it, stay on it.
- One commit with the failing tests, the fix and the changeset: `fix(ai): check the price table on every aiMiddleware call`. Lower case after the colon; the body, in plain prose wrapped at 72 columns, says that a table updated in place kept its first rates and a bad rate added later was never rejected, while the docs say the table is checked on every call. Example subject from this repo: `fix(redact): mask a redactPatterns match that includes a key`.
- NO attribution trailers of any kind (no `Co-Authored-By`, no "Generated with" line), and no mention of AI assistants, agents, plans or plan numbers in any commit, file or changeset. ("AI" as in the `logixlysia/ai` feature is fine.)
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request; your dispatcher does.

## Steps

### Step 1: Write the failing tests

Append to the `describe('aiMiddleware price table checks', ...)` block in `__tests__/ai/cost.test.ts`, after `'accepts a valid table and zero rates'`:

1. `'a rate changed in the table is used by the next aiMiddleware call'`:

   ```ts
   const table = { 'mock-model': { input: 3, output: 15 } }
   const before = await lineAfter(log => callWith(log, mockModel(), table))
   table['mock-model'].input = 6
   const after = await lineAfter(log => callWith(log, mockModel(), table))

   expect(before?.costUsd).toBeCloseTo(0.000111, 12)
   expect(after?.costUsd).toBeCloseTo(0.000147, 12)
   ```

   Each `lineAfter` builds a fresh app and sends one request, so `aiMiddleware` is called once per request, as in an app. `0.000147` is 12 × 6 + 5 × 15 = 147 per million tokens. The test is `async`.

2. `'a bad rate added to a table that was checked before throws'`:

   ```ts
   const table: Record<string, unknown> = { m: { input: 3, output: 15 } }
   expect(() =>
     aiMiddleware(mockLog(), { prices: table } as never)
   ).not.toThrow()
   table.m = { input: -5, output: 15 }
   expect(() => aiMiddleware(mockLog(), { prices: table } as never)).toThrow(
     "logixlysia: invalid aiMiddleware config — prices['m'].input must be a finite number at or above 0, got -5"
   )
   ```

   The dash in the message is an em dash (`—`), copied from the existing `test.each` rows.

**Verify**: `cd packages/logixlysia && bun test __tests__/ai/cost.test.ts` → `26 pass, 2 fail`: exactly these two tests fail (the first gets `0.000111` for the second request, the second does not throw). This was the result of a prototype at `1f3f0d3`. Say in your report what you saw.

### Step 2: Remove the cache

In `src/ai.ts`:

1. Delete the comment and the `checkedPrices` declaration (lines 346-348).
2. In `checkPrices`, replace everything from `const known = checkedPrices.get(prices)` to the final `return checked` with:

   ```ts
   return Object.fromEntries(
     Object.entries(prices).map(([modelId, entry]) => [
       modelId,
       checkPrice(modelId, entry)
     ])
   )
   ```

Change nothing else in the file.

**Verify**:

- `grep -n "checkedPrices\|WeakMap" packages/logixlysia/src/ai.ts` → no output.
- `cd packages/logixlysia && bun test __tests__/ai` → 0 fail, including the two new tests.
- `bun run typecheck` → exit 0.

### Step 3: Changeset

Create `.changeset/ai-prices-checked-each-call.md`:

```md
---
'logixlysia': patch
---

`aiMiddleware(log, { prices })` now checks and reads the price table each time it is called, as the docs say. Before, a table object was checked the first time it was seen and its rates were kept, so a rate you later changed in the same object was ignored and a bad rate you added was never rejected.
```

**Verify**: `bun run lint` → exit 0 (this includes `scripts/check-changeset.ts`).

Commit.

### Step 4: Full checks

Run `bun run check` → exit 0. If `turbo` appended a block to the root `AGENTS.md`, run `git checkout -- AGENTS.md`. Then `git status --short` → prints nothing.

## Test plan

- Two new tests in `__tests__/ai/cost.test.ts`, inside `describe('aiMiddleware price table checks')`, modelled after that block's existing tests:
  - a rate changed in place is used by the next `aiMiddleware` call (the bug);
  - a bad rate put into a table that already passed a check is rejected by the next call (the docs promise).
- Every existing test in `__tests__/ai` keeps passing unchanged.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "checkedPrices" packages/logixlysia/src/ai.ts` prints nothing
- [ ] `cd packages/logixlysia && bun test __tests__/ai/cost.test.ts` reports `28 pass` and `0 fail`
- [ ] `.changeset/ai-prices-checked-each-call.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only the three in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI assistants, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- `src/ai.ts:346-373` does not match the excerpt (the code has drifted).
- Step 1's first test passes before Step 2: the cache is gone or works differently than described; report what you see.
- After Step 2 an existing test fails. No existing test asserts the cache, so a failure means something else depends on it; report the test and do not change what it asserts.
- `git log -S checkedPrices` shows a commit after `e13b080` that touched the cache with a reason (a measured cost); report it before removing the cache.

## Maintenance notes

- The table is checked once per `aiMiddleware` call, which is once per request that wraps a model. A table with thousands of models would make this visible; if a measurement ever shows it, cache by a version the user bumps, not by object identity, so an in-place change is never silently ignored.
- A middleware already created keeps the copy it was given. A reviewer should confirm that `checkPrice` still returns a new object per entry, so a change to the table during a request does not reach a call in flight.
