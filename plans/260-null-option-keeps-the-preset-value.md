# Plan 260: A `null` option counts as unset, so it never overrides a preset value

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/config/resolve-options.ts packages/logixlysia/__tests__/config/resolve-options.test.ts packages/logixlysia/__tests__/config/redact-keys-format-validation.test.ts packages/logixlysia/__tests__/config/transports-validation.test.ts packages/logixlysia/__tests__/config/option-types-validation.test.ts apps/docs/content/configuration.mdx apps/docs/content/features/presets.mdx` Anything that does not match the excerpts below is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

`resolveOptions({ preset: 'prod', config: { autoRedact: null } })` returns `autoRedact: null`, and every reader checks `autoRedact === true`, so PII masking is silently off under `prod`. Config read from JSON, YAML, or a helper that maps a missing environment variable to `null` hits this. The docs (`configuration.mdx:23`) already promise that a `null` counts as unset, yet 12 options throw on `null` at startup, so the sentence is false in both directions.

After this plan, a top-level `null` in `config` is dropped before the preset merge, for every option except `requestId`. It keeps the preset value, or gets the default without a preset. No option throws on a top-level `null` except `requestId`, which throws as it does today.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**The merge drops only `undefined`** (`src/config/resolve-options.ts:533-545`):

```ts
const mergeConfig = (base, config?) => {
  const override = config ?? {}
  const defined = Object.fromEntries(
    Object.entries(override).filter(([, value]) => value !== undefined)
  ) as NonNullable<Options['config']>
  const merged: NonNullable<Options['config']> = { ...base, ...defined }
```

**`resolveOptions`** (`src/config/resolve-options.ts:686-712`) merges only when a preset is set (`const resolved = preset ? { ...options, config: mergeConfig(...) } : options`), then runs ten `validate*` functions and two normalisers. It is the only path from user options to the logger (`src/index.ts:486`, `src/logger/index.ts:356`).

**Readers of `autoRedact`** check `=== true`: `src/logger/emit.ts:175`, `src/index.ts:648`, `src/logger/handle-http-error.ts:54`, `src/websocket/wrap-ws.ts:265`.

**Options that throw on `null` today** (probe at `1f3f0d3`): `redactKeys`, `redactPatterns`, `timestamp`, `consoleFormat`, `customLogFormat`, `slowThreshold`, `verySlowThreshold`, `transports`, `flushTimeoutMs`, `waitUntil`, `enrichers`, `fileFormat`. Each validator tests `=== undefined` only. Tests pin four of those throws: `__tests__/config/redact-keys-format-validation.test.ts:29` (`redactKeys`) and `:57` (`customLogFormat`), `__tests__/config/transports-validation.test.ts:22` (`waitUntil`), and the `[null, 'null']` row of "rejects timestamp %p" in `__tests__/config/option-types-validation.test.ts:96-104`.

**Options that already accept `null`**: `validateOptionTypes` skips `value !== null` (`:582`), `validateOptionValues` skips `value === null` (`:651`), `validateLogFilter` returns on `logFilter === null` (`:287`). `__tests__/config/option-types-validation.test.ts:162-182` pins 19 options as "treats null as unset and still logs".

**`requestId: null` throws** in `validateRequestId` (`:399`): `must be a boolean or an object, got null`. It must keep throwing.

**Docs**: `apps/docs/content/configuration.mdx:23` says "A `null` value counts as unset and gets the default, except `requestId: null`, which throws." `apps/docs/content/features/presets.mdx:76` says only that an `undefined` key keeps the preset value.

## Decision

Drop top-level `null` keys (except `requestId`) at the start of `resolveOptions`, before the merge. One boundary makes the documented rule true for every option, on both the preset and the no-preset path. The per-validator `null` skips become dead and are removed. Nested `null`s (`redactKeys: ['a', null]`, `requestId: { generator: null }`, an enricher phase of `null`) keep throwing; they are a wrong value inside a set option, not an unset option. The alternative, rewriting the docs to list 12 exceptions, still needs the preset fix and leaves a rule users cannot remember.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Focused tests (in `packages/logixlysia`) | `bun test __tests__/config` | all pass |
| Full gate (repo root) | `bun run check` | exit 0 |

## Scope

**In scope**: `src/config/resolve-options.ts`; `__tests__/config/resolve-options.test.ts`, `redact-keys-format-validation.test.ts`, `transports-validation.test.ts`, `option-types-validation.test.ts`; `apps/docs/content/configuration.mdx`, `apps/docs/content/features/presets.mdx`; `.changeset/null-option-keeps-the-preset-value.md` (create).

**Out of scope**: the `Options` type (it does not admit `null` and should not start to); nested `null` handling; `requestId: null` behaviour.

## Steps

### Step 1: Drop top-level `null` options at the boundary

In `src/config/resolve-options.ts`, add `dropNullOptions(config)` that returns `config` without its `null`-valued keys, keeping `requestId`. Call it first in `resolveOptions`, so both paths use the result: `config: preset ? mergeConfig(PRESET_DEFAULTS[preset], config) : config`. Remove the dead `null` checks at `:287`, `:582` and `:651`.

**Verify** (in `packages/logixlysia`): `bun -e "import {resolveOptions} from './src/config/resolve-options'; console.log(resolveOptions({preset:'prod',config:{autoRedact:null}}).config.autoRedact)"` prints `true`.

### Step 2: Tests

In `__tests__/config/resolve-options.test.ts`, next to "undefined config keys keep the preset value", add: `null` keys keep the preset value under `prod`; each of the 12 formerly throwing options accepts `null` without a preset and comes back absent; `requestId: null` still throws, with and without a preset. Delete the four pinned throws (`redactKeys: null`, `customLogFormat: null`, `waitUntil: null`, and the `timestamp` `null` row); the new table covers them.

**Verify**: the new preset test fails against `1f3f0d3`'s `src/` and passes on the branch; `bun test __tests__/config` passes.

### Step 3: Docs and changeset

`configuration.mdx:23`: a `null` option counts as unset, so it keeps the preset value or gets the default; only `requestId: null` throws. `presets.mdx:76`: an `undefined` or `null` key does not override the preset. Changeset `'logixlysia': patch`, naming the `autoRedact: null` under `prod` fix and that the 12 options no longer throw on `null`.

**Verify**: `bun run check` from the repo root exits 0.

## Done criteria

- [ ] `resolveOptions({ preset: 'prod', config: { autoRedact: null } }).config.autoRedact === true`
- [ ] No top-level option except `requestId` throws on `null`
- [ ] `requestId: null` throws the same message as before
- [ ] `bun run check` exits 0
- [ ] Only in-scope files changed (`git diff --stat origin/main...HEAD`)

## STOP conditions

- A reader of resolved options treats `null` differently from an absent key in a way a test pins (search `=== null` / `!== null` on config keys outside `src/config/`).
- Some path builds the logger from options that skip `resolveOptions`.
- Removing a pinned throw test would drop coverage of a nested-`null` check.

## Maintenance notes

- A new option needs no `null` handling of its own; `dropNullOptions` covers it.
- An option whose `null` must mean something other than unset goes next to `requestId` in the exception, with the docs sentence updated.
