# Plan 201: A thrown `Response` is logged as the response it is

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/index.ts packages/logixlysia/__tests__/plugin` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

Elysia answers a handler that does `throw new Response('Forbidden', { status: 403 })` with that response; it is a common way to short-circuit from a helper. The plugin logs the right status but treats the `Response` as an error object, so the line reads `WARNING 403 Non-Error object` and transports receive a bogus `error` payload. `throw status(403)` already gets a clean line. A probe on `bada614`, with `aot` on and off, printed `resp client=403 line= [["WARNING",403,"Non-Error object"]]`. After this plan a thrown `Response` is logged like a returned one.

## Current state

`packages/logixlysia/src/index.ts:167-179`:

```ts
/**
 * Whether what a request threw is a `status()` result, which is a response
 * and not an error. Inspecting a thrown value can itself throw (a getter on
 * a hand-built object), and that must never reach the request, so such a
 * value counts as an error.
 */
const threwStatusResponse = (thrown: unknown): boolean => {
  try {
    return isStatusResponse(thrown)
  } catch {
    return false
  }
}
```

Its one caller, `packages/logixlysia/src/index.ts:733-735`, inside the function that closes a request:

```ts
record.phase = 'closed'
const answered = threwStatusResponse(record.error)
const error = answered ? undefined : record.error
```

`isStatusResponse` comes from `packages/logixlysia/src/helpers/status.ts:80` and recognises only Elysia's `status()` result classes. The text `Non-Error object` comes from `packages/logixlysia/src/utils/error.ts:6`, used when a thrown object has no string `message`.

The request can also be closed on the hook path (when the plugin is mounted inside `group()` or `guard()`, or the app runs with `aot: false`); `packages/logixlysia/__tests__/plugin/hook-path-thrown-error.test.ts` and `hook-path-status.test.ts` show how tests build those layouts. `packages/logixlysia/__tests__/plugin/status-resolution.test.ts` shows how tests capture a line's level, status, message and `error` with a transport.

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

- `packages/logixlysia/src/index.ts`
- `packages/logixlysia/__tests__/plugin/thrown-response.test.ts` (create)
- `.changeset/thrown-response-line.md` (create)

**Out of scope** (do NOT touch):

- `packages/logixlysia/src/helpers/status.ts` and `packages/logixlysia/src/utils/error.ts`. `isStatusResponse` has other callers that must keep meaning "a `status()` result".
- How a thrown `Error`, string or plain object is logged.
- The response's body. Do not read it: reading consumes the stream the client is about to receive.

## Git workflow

- You are already on branch `fix/thrown-response-line` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/thrown-response-line.md` with exactly this shape, the bump being `patch`:

  ```md
  ---
  'logixlysia': patch
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing tests

Create `packages/logixlysia/__tests__/plugin/thrown-response.test.ts`, modelled on `status-resolution.test.ts`. A capturing transport records `[level, meta.status, message, meta.error]` for each line. Cases, each asserting the client's status and exactly one line:

1. Root app, route throws `new Response('Forbidden', { status: 403 })` → client 403; line `WARNING`, status 403, message `''`, `error` undefined.
2. Same route with `new Elysia({ aot: false })` → same line.
3. Plugin mounted inside `group()` as `hook-path-thrown-error.test.ts` does it → same line.
4. Route throws `new Response('down', { status: 503 })` → client 503; line `ERROR`, status 503, `error` undefined.
5. Route throws `new Response('ok')` → client 200; line `INFO`, status 200.
6. Control: route throws `new Error('boom')` → line `ERROR`, status 500, message `boom`, `error` defined (unchanged behaviour).

Assert also that the client can still read the body (`await response.text()` is `'Forbidden'` in case 1).

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin/thrown-response.test.ts` → cases 1 to 5 fail on the message or the `error` field; case 6 passes. If a case fails on the status instead, note it and continue; Step 2 may not fix that and it becomes a STOP condition.

### Step 2: Count a thrown `Response` as answered

Rename `threwStatusResponse` to a name that covers both cases (for example `threwAnswer`) and make it return true when the thrown value is `instanceof Response` or `isStatusResponse(thrown)`, keeping the `try`/`catch`. Update its doc comment and its caller. Then check the other places a thrown value is turned into a line: `grep -n "isStatusResponse(" packages/logixlysia/src/index.ts packages/logixlysia/src/logger/*.ts`. Change one only if a test from Step 1 still fails because of it, and only in `index.ts`.

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin` → all pass.

### Step 3: Changeset and full check

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- One new file with the six cases above.
- Patterns: `status-resolution.test.ts` for capturing lines, `hook-path-thrown-error.test.ts` for the `group()` layout.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The six cases pass; cases 1 to 5 failed before Step 2
- [ ] `grep -c "threwStatusResponse" packages/logixlysia/src/index.ts` prints `0`
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- Any case logs a status different from the one the client received after Step 2.
- Making a case pass needs a change outside `index.ts`.
- The suite on the `group()` layout (case 3) cannot be made to pass without a timer or delay.

## Maintenance notes

- A thrown `Response` now has no `error` on its line, so tail sampling's `keep` predicate no longer sees it as `error`. It still sees the status.
- Reviewer: confirm no code path reads the thrown response's body.
