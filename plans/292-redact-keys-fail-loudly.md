# Plan 292: A `redactKeys` entry that cannot work says so, instead of crashing or doing nothing

> **Drift check (run first)**: `git diff --stat 612274d..origin/main -- packages/logixlysia/src/config/resolve-options.ts packages/logixlysia/src/utils/redact.ts packages/logixlysia/src/logger/index.ts`. Plan 290 changes `redact.ts` in the card code only (expected). Any change to `validateRedactKeys`, `buildPinoRedactPaths` or `autoRedactOptions` is a STOP condition.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: bug
- **Branch**: `improve/p20a-292-redact-keys-fail-loudly`
- **Planned at**: commit `612274d`, 2026-12-15

## Why this matters

Three ways a `redactKeys` list goes wrong today, none with a useful message:

1. **An empty entry crashes the app.** `REDACT_KEYS=ssn, ` split on `,` gives `['ssn', '']`. With any preset (they all set `config.pino`, so pino is built at construction, `src/logger/index.ts:~191`), `logixlysia({ preset: 'prod', config: { redactKeys: ['ssn', ''] } })` throws `null is not an object (evaluating 'first[1]')` from inside pino. Without a preset but with `autoRedact`, the first request that touches `store.pino` answers 500 instead.
2. **A key holding `"`, `\`, `[` or `]` crashes the same way** (`['x-"weird']` throws pino's `Invalid redaction path`), because `buildPinoRedactPaths` (`src/utils/redact.ts:~308`) pastes the key into a pino path, bracket-quoted only when it holds `-`.
3. **`redactKeys` without `autoRedact` does nothing, silently.** Redaction rules exist only when `autoRedact === true` (`src/logger/emit.ts:67-73`, `src/logger/index.ts:86`). With `{ redactKeys: ['customerSsn'] }` alone, `customerSsn` reaches console, file and transports in clear text. The sibling option `redactPatterns` throws `needs autoRedact: true` for exactly this reason (`resolve-options.ts:~493`). Throwing here would break the common `preset: isProd ? 'prod' : 'dev'` setup that keeps one `redactKeys` list, so this plan warns instead.

After this plan:

- An empty or whitespace-only entry throws at construction: `logixlysia: invalid redactKeys config — redactKeys[1] is empty`, the same prefix and index style the validator already uses.
- A key pino cannot express as a path is bracket-quoted safely, or, if pino still cannot take it, left out of pino's paths only (the plugin's own key masking still masks it everywhere). It never throws.
- A non-empty `redactKeys` without `autoRedact: true` prints one `console.warn` at construction: `logixlysia: redactKeys has no effect without autoRedact: true`.

## Current state (`packages/logixlysia/`)

- `src/config/resolve-options.ts:~432` `validateRedactKeys(config)`: checks array-of-strings only, throws `TypeError` with `REDACT_KEYS_ERROR` = `'logixlysia: invalid redactKeys config —'` and `redactKeys[${index}] must be a string, got …`.
- `src/config/resolve-options.ts:~493` `normalizeRedactPatterns` throws `needs autoRedact: true`.
- `src/utils/redact.ts:~308` `buildPinoRedactPaths(extraKeys)`: `key.includes('-') ? ['["key"]', '*["key"]'] : [key, '*.key']`.
- `src/logger/index.ts:81-95` `autoRedactOptions` passes those paths to pino.
- `apps/docs/content/configuration.mdx:115-125` documents `redactKeys` and its validation message.
- Tests: find the existing `redactKeys` validation tests with `grep -rn "invalid redactKeys" packages/logixlysia/__tests__` and add next to them.

## Steps

1. Tests (red first):
   - `['ssn', '']` and `['ssn', '  ']` throw `invalid redactKeys config — redactKeys[1] is empty` with and without a preset.
   - `{ preset: 'prod', config: { redactKeys: ['x-"weird', 'a]b', 'back\\slash', 'dotted.key'] } }` constructs, and a record and a `store.pino` call carrying those keys at top level have them masked (`[REDACTED]`). Note `dotted.key` must keep working on `store.pino` as a pino path (it does today: check before and after).
   - With `{ config: { redactKeys: ['customerSsn'] } }` (no `autoRedact`), construction calls `console.warn` once with the message above (spy on `console.warn`); with `autoRedact: true` or with `redactKeys: []` it does not.
2. Implement in `validateRedactKeys` (empty check, then the warn: put the warn where the validator runs once per plugin construction; check how `resolveOptions` is called so the warn fires once per `logixlysia()` call, not per request) and in `buildPinoRedactPaths` (quote with `JSON.stringify(key)` inside brackets when the key is not a plain identifier-or-dotted path; test that pino accepts it; skip only what pino still rejects, decided by a small check at path build time, not by try/catch around pino construction).
3. Docs: in `configuration.mdx` `redactKeys`, say that it needs `autoRedact: true` (lead with it), that an empty entry throws, and that without `autoRedact` the plugin warns once at startup.
4. `bun run check`.

## Changeset

`.changeset/redact-keys-fail-loudly.md`, patch: "`redactKeys` fails loudly where it cannot work. An empty entry, as a trailing comma in an environment variable gives, now throws `invalid redactKeys config` at startup instead of a pino error, and a key with a quote or bracket in it no longer crashes the app. A `redactKeys` list without `autoRedact: true` masks nothing, as before, and now prints a warning once at startup."

## Done criteria

- New tests red on main's `src/`, green on branch; `bun run check` exits 0.
- Diff: `resolve-options.ts`, `redact.ts` (only `buildPinoRedactPaths`), tests, `configuration.mdx`, the changeset.

## STOP conditions

- A preset or an existing test sets `redactKeys` without `autoRedact` and would now warn during the test suite in a way that fails a test that asserts on `console.warn` output; report which.
- `resolveOptions` runs more than once per plugin and the warn cannot be made once-per-plugin without a module-level flag.

## Out of scope

Making dotted entries work on the plugin's own JSON lines (deferred); `redactPatterns`.

## Delivery (same for every plan in this set)

- Work in your own git worktree. Run `bun install` first; a fresh worktree has no `node_modules`.
- Branch from `origin/main` as `improve/p20a-<nnn>-<slug>` (the plan names it).
- Atomic Conventional Commits that read like a person wrote them, e.g. `test(redact): …` then `fix(redact): …`, or one `fix(...)` commit when the test and fix belong together. **No AI attribution of any kind**: no `Co-Authored-By` trailer, no "Generated with" line.
- Do not mention the reference logging library this repo is compared with in code, comments, commits or the changeset.
- Every diff that touches `packages/logixlysia/` adds `.changeset/<slug>.md`:
  ```
  ---
  'logixlysia': patch
  ---

  <one paragraph, plain English, what a user sees change>
  ```
- Prove the new test fails on `main`'s source: stash or revert only the `src/` change, run the test, see it fail, restore.
- Gate: from the repo root `bun run check` must exit 0 (lint, changeset check, lockfile check, typecheck, build, tests). Never disable a lint rule or edit lint config; change the code until lint passes. Comment only a non-obvious why.
- Do not edit anything under `plans/`. Do not push and do not open a PR; the reviewer does that.
- Report format:
  ```
  STATUS: COMPLETE | STOPPED
  STEPS: per step, done/skipped + command result
  STOPPED BECAUSE: (only if STOPPED)
  FILES CHANGED: list
  RED/GREEN: the test command and its result on main's src and on the branch
  NOTES: deviations, surprises, judgment calls
  ```
