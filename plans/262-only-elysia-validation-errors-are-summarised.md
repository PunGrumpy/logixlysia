# Plan 262: Only Elysia's validation errors are summarised; an app error named `ValidationError` keeps its message and stack

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/utils/error.ts packages/logixlysia/__tests__/errors/validation-shape.test.ts apps/docs/content/usage.mdx` prints nothing. Anything else is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: MED (the check guards a redaction boundary)
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

Logixlysia turns a validation error into a summary such as `Validation failed (body): /password` and drops its message and stack, because Elysia 1.x writes the submitted body into that message. It recognises such an error by its `code` (Elysia's own discriminant), and also by a `name` or `constructor.name` of `ValidationError`. Mongoose, Sequelize, Joi, Yup, class-validator and many apps name their own errors `ValidationError`. With the default `logErrorPayload: false`, such an error thrown from a handler is logged as `Validation failed (request)`, with no message, no stack and no `error.at`. A 500 from a failed Mongoose save loses all its detail. After this plan, only Elysia's errors are summarised, by `code` on both Elysia lines, and every other error is logged like any other.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/utils/error.ts`: `normalizeLoggedError` and the validation summary.
  - `isElysia2ValidationShape` (lines 54-63) accepts `code === 'validation' && typeof type === 'string' && Array.isArray(errors)`.
  - `isValidationErrorLike` (lines 65-85) accepts `code === 'VALIDATION'`, the 2.x shape, `value.name === 'ValidationError'` or `value.constructor?.name === 'ValidationError'`.
  - `readValidationRecord` (line 209) calls it. `normalizeLoggedError` (lines 297-320) builds the summary, which has no `stack`.
- `__tests__/errors/validation-shape.test.ts`: the shape tests. Two tests already cover a bundler-renamed error: `recognises an Elysia 2 error by its code once a bundler renamed it` (fake 2.x error) and `recognises Elysia's own once a bundler renamed it` (a real error from the installed Elysia; CI's 2.x jobs run it on 2.x).
- `__tests__/_helpers/elysia.ts`: `isElysia2`. Version-gated tests use `test.skipIf(...)`, for example `__tests__/plugin/final-line.test.ts:407`.

**What Elysia's own errors carry** (checked at `1f3f0d3`):

- Elysia 1.4.32: the `ValidationError` constructor always sets `this.code = "VALIDATION"` (`node_modules/elysia/dist/error.mjs:454`).
- Elysia 2.0.0-rc.9 and 2.0.0-beta.32 (CI's `rc` and `next` tags): `readonly code = 'validation'`. `errors` is a lazy array. `type` is `string | undefined` (`src/error.ts:385-395` in the rc.9 package).
  - Every error raised while handling a request carries a string `type`: body, query, response, `status()`, guards, `afterHandle`, `mapResponse`, TypeBox and Standard Schema.
  - Elysia 2 exports `Validator` (`src/index.ts:43`). `Validator.create(schema).From(value)`, `.EncodeFrom(value)` and `.FromSync(value)` without a type argument throw a real `ValidationError` whose `type` is `undefined`. That error fails today's 2.x shape and is caught only by its name.

**Decision: how to keep the untyped 2.x error summarised.**

- **A (chosen):** drop both name checks and widen the 2.x shape to `code === 'validation' && (type === undefined || typeof type === 'string') && Array.isArray(errors)`. This is minification-safe. The cost is that an app error with `code: 'validation'`, an `errors` array and no `type` is summarised too. That is far narrower than matching every `ValidationError` name.
- B: keep a name check for errors that have `code: 'validation'` and an `errors` array. A bundler that renames the class loses this case.
- C: accept the loss, since only the app's own call builds an untyped error. Its message, from the validator's first issue, could then quote submitted values.

## Commands you will need

Run from the repository root unless a `cd` is shown.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/errors/validation-shape.test.ts` | 0 fail |
| On Elysia 2 (as CI) | `cd packages/logixlysia && bun add --dev elysia@2.0.0-rc.9 "exact-mirror@^1.2.7" && CI=true bun test __tests__/errors/validation-shape.test.ts`, then `git checkout -- packages/logixlysia/package.json bun.lock && bun install` | 0 fail, 0 skip |
| Format | `bun run format` | exit 0 |
| Everything | `bun run check` | exit 0 |

## Scope

**In scope**:

- `packages/logixlysia/src/utils/error.ts`
- `packages/logixlysia/__tests__/errors/validation-shape.test.ts`
- `apps/docs/content/usage.mdx` (line 242)
- `.changeset/only-elysia-validation-errors-are-summarised.md` (create)

**Out of scope**:

- An app error with `code: 'VALIDATION'` (the 1.x spelling) is still summarised while `logErrorPayload` is off. That behavior has its own tests, `an application error coded VALIDATION`, and it decides by code, not name.
- `carriesValidationData`, `readValidationRecord` and the summary's fields.

## Git workflow

- Branch `improve/p19-262-only-elysia-validation-errors-are-summarised` from `origin/main`.
- Conventional Commits, for example `fix(errors): ...`. No trailers, and no mention of AI, agents or plans.
- Do not push and do not open a PR.

## Steps

### Step 1: Failing tests

Append to `__tests__/errors/validation-shape.test.ts`:

1. `an application error named ValidationError` / `keeps its message and stack`. For both `logErrorPayload` values, check two errors: an instance of a `class ValidationError extends Error` whose constructor sets `this.name = 'ValidationError'` (lint rule `unicorn/custom-error-definition` requires it), and an `Error` with `name: 'ValidationError'` and an `errors` array (the Mongoose/Sequelize shape). Each keeps `message`, `name` and `stack`, and has no `failedPaths`.
2. `reaches the transports with its message and stack`. A route throws the class instance. The transport's message is the error's message, and `meta.error.stack` is its stack.
3. `Elysia 2's validator called by the app` / `is summarised though its error names no part of the request`. Use `test.skipIf(Validator === undefined)`, with `Validator` read from `import * as elysiaModule from 'elysia'` through an `as unknown as { Validator?: ... }` cast, because the typecheck runs against 1.4. Call `Validator.create(t.Object({ password: t.String({ minLength: 8 }) })).From(body)` and catch the error. Assert its `type` is `undefined`. Rename it the way the existing minified test does, so the test cannot pass on the name. Then expect the message `Validation failed (request): /password` and no `stack`.

**Verify**: the file shows tests 1 and 2 failing and test 3 skipped on Elysia 1.4. On rc.9, with the source still unchanged, all three fail.

### Step 2: The fix

In `src/utils/error.ts`, remove `value.name === 'ValidationError' ||` and `value.constructor?.name === 'ValidationError'` from `isValidationErrorLike`. Change the 2.x condition to `(type === undefined || typeof type === 'string')`. Rewrite the comment to say that the check is by code, not name, and why.

**Verify**: the file has 0 fail on 1.4 (1 skip), and 0 fail and 0 skip on rc.9 and beta.32.

### Step 3: Docs and changeset

- `usage.mdx:242`: say that an Elysia validation error is summarised, and that an error merely named `ValidationError` is logged like any other.
- Add a `'logixlysia': patch` changeset.

### Last step

`bun run check` exits 0. `git diff --name-only origin/main...HEAD` lists only the in-scope files.

## Done criteria

- [ ] `grep -c "name === 'ValidationError'" packages/logixlysia/src/utils/error.ts` prints `0`
- [ ] The validation-shape file has 0 fail on Elysia 1.4, rc.9 and beta.32, and 0 skip on the 2.x lines
- [ ] The two existing bundler-rename tests pass unchanged
- [ ] `bun run check` exits 0

## STOP conditions

- An Elysia validation error raised while handling a request lacks `code`, or on 2.x lacks an `errors` array.
- An existing test in `validation-shape.test.ts` or `__tests__/logger/handle-http-error.test.ts` fails, other than one that relied on the name alone.
- The `Validator` test runs on Elysia 1.4: it should be skipped there.

## Maintenance notes

- If Elysia 2 drops `code` or the lazy `errors` array, its errors stop being summarised and their messages reach the log. The rc/next CI jobs run the real-error tests, so they would catch it.
- A reviewer should check that no name-based check is left anywhere in the summary path, and that the 2.x shape still requires `errors` to be an array, so an app error coded `validation` without failures keeps its message.
