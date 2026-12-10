# Plan 198: A wrong-typed `autoRedact`, `useAsyncLocalStorage`, `onError` or `logFilePath` is rejected when the plugin is created

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/config/resolve-options.ts packages/logixlysia/__tests__/config apps/docs/content/configuration.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

Every place that applies redaction tests `config?.autoRedact === true`. A configuration built from the environment, such as `autoRedact: process.env.AUTO_REDACT`, passes the string `'true'`, the app starts without a word, and secrets are logged in clear. A probe on `bada614` confirmed it: `autoRedact: true` logged `{"password":"[REDACTED]"}`, while `autoRedact: 'true'` and `autoRedact: 1` logged the password. Earlier work made `redactKeys`, `customLogFormat`, `enrichers`, `transports` and `requestId.generator` fail at startup with an error that names the option. This plan does the same for the four options still unchecked.

## Current state

`packages/logixlysia/src/config/resolve-options.ts` validates options when `logixlysia()` is called. The entry point is at lines 531-554:

```ts
/** Applies preset defaults; explicit `config` keys override preset values. */
export const resolveOptions = (options: Options = {}): Options => {
  const { preset } = options
  if (preset && !VALID_PRESETS.has(preset)) {
    throw new Error(`logixlysia: invalid preset — ${preset}`)
  }

  const resolved = preset
    ? {
        ...options,
        config: mergeConfig(PRESET_DEFAULTS[preset], options.config)
      }
    : options

  validateLogRotation(resolved.config)
  validateSampling(resolved.config)
  validateFormatting(resolved.config)
  validateLogFilter(resolved.config)
  validateOutput(resolved.config)
  validateEnrichers(resolved.config)
  validateRequestId(resolved.config)
  validateRedactKeys(resolved.config)
  return normalizeRedactPatterns(resolved)
}
```

The exemplar to copy is `validateRedactKeys`, lines 400-419, which reads the option as `unknown`, returns when it is `undefined`, and throws a `TypeError` whose message starts with a per-option prefix and ends with `got ${describeType(value)}`:

```ts
const REDACT_KEYS_ERROR = 'logixlysia: invalid redactKeys config —'

const validateRedactKeys = (config: Options['config']): void => {
  const redactKeys: unknown = config?.redactKeys
  if (redactKeys === undefined) {
    return
  }
  if (!Array.isArray(redactKeys)) {
    throw new TypeError(
      `${REDACT_KEYS_ERROR} must be an array of strings, got ${describeType(redactKeys)}`
    )
  }
```

`describeType` (line 77) returns `'null'` for `null` and `typeof value` otherwise.

The four options are declared in `packages/logixlysia/src/types/config.ts`: `autoRedact?: boolean` (line 325), and `useAsyncLocalStorage`, `onError` and `logFilePath` in the same `config` object. Confirm each one's declared type there before writing its check (`grep -n "useAsyncLocalStorage\|onError?\|logFilePath" packages/logixlysia/src/types/config.ts`).

The exemplar test file is `packages/logixlysia/__tests__/config/redact-keys-format-validation.test.ts`.

`packages/logixlysia/CHANGELOG.md` records the earlier startup checks as patch changes (search it for `redactKeys`).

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

- `packages/logixlysia/src/config/resolve-options.ts`
- `packages/logixlysia/__tests__/config/option-types-validation.test.ts` (create)
- `apps/docs/content/configuration.mdx`
- `.changeset/auto-redact-checked-at-startup.md` (create)

**Out of scope** (do NOT touch):

- The call sites that test `autoRedact === true`. Do not loosen them to accept truthy values.
- Coercing a string to a boolean. A wrong type is an error, not something to repair.
- Any other option.

## Git workflow

- You are already on branch `fix/auto-redact-checked-at-startup` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/auto-redact-checked-at-startup.md` with exactly this shape, the bump being `patch`:

  ```md
  ---
  'logixlysia': patch
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing tests

Create `packages/logixlysia/__tests__/config/option-types-validation.test.ts`, modelled on `redact-keys-format-validation.test.ts`. For each option assert that `logixlysia({ config: { <option>: <bad> } })` throws a `TypeError` whose message names the option and the received type, and that the valid values and `undefined` do not throw:

| Option | Bad values to test | Message must contain |
| --- | --- | --- |
| `autoRedact` | `'true'`, `1`, `null` | `invalid autoRedact config` and `must be a boolean, got string` (then `number`, `null`) |
| `useAsyncLocalStorage` | `'false'`, `0` | `invalid useAsyncLocalStorage config` and `must be a boolean` |
| `onError` | `'log'`, `{}` | `invalid onError config` and `must be a function` |
| `logFilePath` | `42`, `{}` | `invalid logFilePath config` and `must be a string` |

Also assert that `logixlysia({ preset: 'prod' })` still does not throw (the preset sets `autoRedact: true`).

Pass the bad values through a cast, as the exemplar test does, so the test file type-checks.

**Verify**: `cd packages/logixlysia && bun test __tests__/config/option-types-validation.test.ts` → the bad-value tests fail with "expected to throw".

### Step 2: Add the checks

In `resolve-options.ts` add one function, `validateOptionTypes`, placed above `resolveOptions`, that checks the four options in the exemplar's style, and call it from `resolveOptions` after `validateRedactKeys(resolved.config)`. Messages: `logixlysia: invalid <option> config — must be a <boolean|function|string>, got ${describeType(value)}`. If any of the four turns out to be declared with a different type in `types/config.ts`, check for that declared type and say so in your report.

**Verify**: `cd packages/logixlysia && bun test __tests__/config` → all pass.

### Step 3: Docs

In `apps/docs/content/configuration.mdx`, find where the page already says an option is rejected when the plugin is created (`grep -n "when the plugin is created\|at startup" apps/docs/content/configuration.mdx`). In the `autoRedact` section add one sentence: a value that is not a boolean, such as the string `'true'` read from an environment variable, is rejected when the plugin is created. Do the same in one sentence each for the other three options if they have a section; skip one that has none.

**Verify**: `grep -n "autoRedact" apps/docs/content/configuration.mdx | grep -c "rejected"` → at least `1`.

### Step 4: Changeset and full check

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- One new test file, cases as in the Step 1 table, about 12 assertions.
- Pattern: `packages/logixlysia/__tests__/config/redact-keys-format-validation.test.ts`.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The new test file passes; its bad-value tests failed before Step 2
- [ ] `grep -c "validateOptionTypes" packages/logixlysia/src/config/resolve-options.ts` prints `2`
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- An existing test passes one of these four options with a type the new check rejects.
- One of the four options is not part of `config` in `types/config.ts`.

## Maintenance notes

- The changeset must say plainly that an app passing a non-boolean `autoRedact` now fails to start, and that before it started with redaction off.
- Reviewer: check `preset: 'prod'` and `preset: 'json'` still start, and that the error is thrown by `logixlysia()` itself, not at the first request.
