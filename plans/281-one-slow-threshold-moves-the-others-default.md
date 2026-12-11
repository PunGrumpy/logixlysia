# Plan 281: Setting only one slow threshold moves the other's default, so a line is never green and slow at once

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/logger/create-logger.ts packages/logixlysia/src/types/config.ts packages/logixlysia/__tests__/logger/colors.test.ts apps/docs/content/configuration.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

`slowThreshold` (default 500 ms) and `verySlowThreshold` (default 1000 ms) colour the duration on the text console: green below `slowThreshold`, yellow up to `verySlowThreshold`, red with a `⚡ slow` badge from there. Startup rejects `slowThreshold > verySlowThreshold`, but only when **both** are set. Set just one past the other's default and the line contradicts itself: `{ verySlowThreshold: 50 }` paints a 100 ms request green **and** badges it slow; `{ slowThreshold: 2000 }` does the same for a 1.5 s request. The docs say this combination throws at startup, and it does not.

This plan makes the unset threshold follow the one you set: `verySlowThreshold: 50` alone also lowers `slowThreshold` to 50, and `slowThreshold: 2000` alone raises `verySlowThreshold` to 2000. That does what the user asked for, keeps every config that starts today starting, and keeps the startup error for the case where both are set and conflict.

Judgment call, made by the planner: the audit proposed throwing at startup when one set threshold crosses the other's default. That would make a config that runs today fail on a patch upgrade, for a cosmetic colour. Following the set value fixes the contradiction without that break.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**Observed at `1f3f0d3`** (Bun 1.4.5, colours on): `{ verySlowThreshold: 2 }` with a 10 ms request printed `\u001b[32m10ms\u001b[39m  \u001b[33m⚡ slow\u001b[39m` (green duration and the badge); `{ slowThreshold: 2000 }` with a 1.5 s request printed `\u001b[32m1.5s\u001b[39m  \u001b[33m⚡ slow\u001b[39m`.

**The defaults and where they are applied.** `src/logger/create-logger.ts`:

```ts
// src/logger/create-logger.ts:14-15
const DEFAULT_SLOW_MS = 500
const DEFAULT_VERY_SLOW_MS = 1000
```

```ts
// src/logger/create-logger.ts:212-220
const getSlowThresholds = (
  options: Options
): { slow: number; verySlow: number } => {
  const { config } = options
  return {
    slow: config?.slowThreshold ?? DEFAULT_SLOW_MS,
    verySlow: config?.verySlowThreshold ?? DEFAULT_VERY_SLOW_MS
  }
}
```

`getSlowThresholds` is the only place the defaults are read (`grep -rn "DEFAULT_SLOW_MS\|DEFAULT_VERY_SLOW_MS" src` shows only lines 14-15 and 217-218). Its result feeds `colorDurationText` (`:222-245`), which picks green below `slow`, yellow below `verySlow`, red otherwise, and sets `isVerySlow = ms >= verySlow` for the badge, and the `{speed}` token.

**The startup check**, `src/config/resolve-options.ts:227-235`, compares only when both are set:

```ts
if (
  slowThreshold !== undefined &&
  verySlowThreshold !== undefined &&
  slowThreshold > verySlowThreshold
) {
  invalidFormatting(
    `slowThreshold (${slowThreshold}) must not exceed verySlowThreshold (${verySlowThreshold})`
  )
}
```

It stays as it is. `__tests__/config/resolve-options.test.ts:275-290` pins it.

**The doc comments**, `src/types/config.ts:266-270` and `:289-293`:

```ts
  /**
   * ... non-negative number, and must not exceed `verySlowThreshold`.
   */
  slowThreshold?: number
```

```ts
  /**
   * Duration (ms) at or above this uses red + `{speed}` badge; default 1000.
   * Must be a finite non-negative number, and must be at least `slowThreshold`.
   */
  verySlowThreshold?: number
```

Read lines 260-293 for the full text before editing.

**The docs**, `apps/docs/content/configuration.mdx:271-295`. Both sections say "`slowThreshold` must not exceed `verySlowThreshold`; otherwise startup throws `logixlysia: invalid formatting config`."

**Tests to model after.** `__tests__/logger/colors.test.ts` forces colours in `beforeAll` and has a `capture(config, method, act)` helper (lines 32-45) that builds a logger with `createLogger({ config })` and returns the first console line. The tests at 223-275 log `logger.log('INFO', request, { status: 200 }, { beforeTime })` with `beforeTime = process.hrtime.bigint() - <ns>`. The status `200` is also printed green, so a test must look at the **duration** text, not just for `\u001B[32m` anywhere: the duration is written as `<n>ms` or `<n.n>s`, wrapped as `\u001B[32m10ms\u001B[39m` when green.

Repo conventions that apply here:

- Tests use `bun:test`. Lint is Ultracite (oxlint + oxfmt); never disable a rule or edit lint config. Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append a block to the root `AGENTS.md`; never commit that (`git checkout -- AGENTS.md`).
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/logger/colors.test.ts` | all pass |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 (lint with the changeset check, typecheck, build, tests with the coverage gate) |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/logger/create-logger.ts` (`getSlowThresholds` only)
- `packages/logixlysia/src/types/config.ts` (the two doc comments only)
- `packages/logixlysia/__tests__/logger/colors.test.ts`
- `apps/docs/content/configuration.mdx` (the `slowThreshold` and `verySlowThreshold` sections only)
- `.changeset/slow-threshold-follows-the-other.md` (create)

**Out of scope** (do NOT touch):

- `src/config/resolve-options.ts` and its tests. The check for both set stays; no new startup error.
- The default values 500 and 1000.
- `README.md` and `skills/logixlysia/SKILL.md`: they show both thresholds set, which is unaffected.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p19b-281-slow-thresholds` from `origin/main`.
- Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `fix(desertant): report each failure kind without the error's content`. NO attribution trailers of any kind and no mention of AI, agents, plans or plan numbers.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do not push and do not open a pull request.

## Steps

### Step 1: Write the failing tests

In `__tests__/logger/colors.test.ts`, next to the duration tests (223-275), add a module-level constant `const GREEN_DURATION = /\u001B\[32m[\d.]+m?s\u001B\[39m/u` and two tests:

1. `verySlowThreshold alone also lowers the green limit` — `capture({ disableFileLogging: true, verySlowThreshold: 2 }, 'info', ...)` with `beforeTime = process.hrtime.bigint() - 10_000_000n` (10 ms). Expect the output to contain `⚡ slow` and **not** to match `GREEN_DURATION`.
2. `slowThreshold alone also raises the slow badge limit` — `capture({ disableFileLogging: true, slowThreshold: 2000 }, ...)` with `beforeTime = process.hrtime.bigint() - 1_500_000_000n` (1.5 s). Expect the output to match `GREEN_DURATION` and **not** to contain `⚡ slow`.

**Verify**: `cd packages/logixlysia && bun test __tests__/logger/colors.test.ts` → exactly these two tests fail (on `1f3f0d3` both lines are green and badged). If any other test fails, STOP.

### Step 2: Let the unset threshold follow the set one

Replace `getSlowThresholds` in `src/logger/create-logger.ts`:

```ts
// Only a pair the user set both halves of is checked at startup, so an unset
// threshold follows the set one instead of contradicting it.
const getSlowThresholds = (
  options: Options
): { slow: number; verySlow: number } => {
  const slowThreshold = options.config?.slowThreshold
  const verySlowThreshold = options.config?.verySlowThreshold
  return {
    slow:
      slowThreshold ??
      Math.min(DEFAULT_SLOW_MS, verySlowThreshold ?? DEFAULT_SLOW_MS),
    verySlow:
      verySlowThreshold ??
      Math.max(DEFAULT_VERY_SLOW_MS, slowThreshold ?? DEFAULT_VERY_SLOW_MS)
  }
}
```

With both set, or neither, the result is what it was. With one set, the other's default moves only as far as needed.

**Verify**: `cd packages/logixlysia && bun test __tests__/logger __tests__/config` → 0 fail.

Commit: `fix(output): let an unset slow threshold follow the one that is set` (source and test). Body: one threshold set past the other's default painted a line green and badged it slow; the startup check only compares a pair the user set both halves of.

### Step 3: Doc comments, docs and changeset

- `src/types/config.ts`: in the `slowThreshold` comment, after "must not exceed `verySlowThreshold`", add "when both are set. Set alone, it raises the default `verySlowThreshold` to match when it is higher." In the `verySlowThreshold` comment, after "must be at least `slowThreshold`", add "when both are set. Set alone, it lowers the default `slowThreshold` to match when it is lower."
- `apps/docs/content/configuration.mdx`, section `slowThreshold` (line 273): change "and `slowThreshold` must not exceed `verySlowThreshold`; otherwise startup throws `logixlysia: invalid formatting config`." to "When you set both, `slowThreshold` must not exceed `verySlowThreshold`; otherwise startup throws `logixlysia: invalid formatting config`. When you set only `slowThreshold` and it is above 1000, `verySlowThreshold` follows it, so `slowThreshold: 2000` alone also moves the red limit to 2000 ms." Make the same change in section `verySlowThreshold` (line 284), ending with: "When you set only `verySlowThreshold` and it is below 500, `slowThreshold` follows it, so `verySlowThreshold: 300` alone also moves the green limit to 300 ms."
- Create `.changeset/slow-threshold-follows-the-other.md`:

  ```md
  ---
  'logixlysia': patch
  ---

  Setting only `slowThreshold` above 1000, or only `verySlowThreshold` below 500, no longer prints a duration in green with the `⚡ slow` badge. The threshold you did not set now follows the one you set. Setting both still throws at startup when `slowThreshold` exceeds `verySlowThreshold`.
  ```

**Verify**: `bun run lint` → exit 0. `bun run typecheck` → exit 0.

Commit: `docs(configuration): say how one slow threshold moves the other` (doc comments, docs, changeset). If `bun run lint` asks for the changeset in the first commit, move it there instead.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Two new tests in `__tests__/logger/colors.test.ts`, one per side, modelled on the duration tests at 223-275 in the same file.
- The existing duration tests (both thresholds set) and `__tests__/config/resolve-options.test.ts:275-290` (the startup check) must pass unchanged.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `cd packages/logixlysia && bun test __tests__/logger/colors.test.ts` reports 0 fail, including the two new tests
- [ ] `git diff origin/main...HEAD -- packages/logixlysia/src/config` prints nothing
- [ ] `.changeset/slow-threshold-follows-the-other.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- `DEFAULT_SLOW_MS` or `DEFAULT_VERY_SLOW_MS` is read anywhere besides `getSlowThresholds` (the fix would then miss a reader).
- An existing test expects a green duration with the slow badge, or a startup error for a single threshold.

## Maintenance notes

- `getSlowThresholds` is the single place that turns the two options into limits. Anything new that reads the thresholds (for example a JSON `slow` flag) must use it, not the raw config.
- A reviewer should check that with both thresholds set, or neither, the result is unchanged.
