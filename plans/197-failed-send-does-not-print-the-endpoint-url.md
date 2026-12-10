# Plan 197: A failed send never prints the endpoint URL

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters SECURITY_MODEL.md` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

Some log backends take their API key in the query string of the endpoint URL, and `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` and the public `createHttpTransport` accept any URL. When a send fails at the network level under Bun, the error `fetch` rejects with carries a `path` property holding the full URL. The adapters pass that error through unchanged, so the key reaches stderr and every `onError` hook, and from there any error monitor. After this plan a network failure is reported as a transport error that names the adapter and the failure code, and carries no URL.

## Current state

`packages/logixlysia/src/adapters/shared.ts` is the HTTP core every adapter uses. The request is made in `attemptPost`, lines 451-471:

```ts
input.signal?.throwIfAborted()
const timeout = AbortSignal.timeout(input.timeout)
let response: Response
try {
  response = await fetch(input.url, {
    body: input.body,
    headers: input.headers,
    method: 'POST',
    redirect: 'error',
    signal: input.signal ? AbortSignal.any([input.signal, timeout]) : timeout
  })
} catch (fetchError) {
  return retryOrRethrow(
    fetchError instanceof Error
      ? fetchError
      : new Error(`[logixlysia] ${input.name} transport: request failed`, {
          cause: fetchError
        }),
    resolveRetryDelay(undefined, attempt)
  )
}
```

The helper for transport errors is at lines 174-178:

```ts
export const transportError = (
  adapter: string,
  detail: string,
  options?: ErrorOptions
): Error => new Error(`[logixlysia] ${adapter} transport: ${detail}`, options)
```

The same file already hides credentials in one case: `withoutCredentials` (lines 191-200) masks the query of an invalid endpoint URL in the startup error. A send failure has no such protection.

A probe on `bada614` under Bun, with an endpoint `http://127.0.0.1:9/v1/logs?api-key=<key>` and nothing listening, printed to stderr:

```
TypeError: ECONNREFUSED: Unable to connect. Is the computer able to access the url?
  path: "http://127.0.0.1:9/v1/logs?api-key=<key>",
 errno: 0,
  code: "ECONNREFUSED"
```

The error's own properties are `code`, `path` and `errno`. Under Node the rejection is `TypeError: fetch failed` with the code on `error.cause.code`.

Tests for this file are in `packages/logixlysia/__tests__/adapters/shared.test.ts` and `http.test.ts`. `packages/logixlysia/__tests__/adapters/helpers.ts` exports `stubFetch`, which replaces `globalThis.fetch`; read how existing tests make the stub reject.

`SECURITY_MODEL.md` at the repository root has an "Existing controls" list.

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

- `packages/logixlysia/src/adapters/shared.ts`
- `packages/logixlysia/__tests__/adapters/shared.test.ts` or `http.test.ts` (add tests; adjust an existing assertion only if it pinned the raw `fetch` error)
- `SECURITY_MODEL.md`
- `.changeset/send-failure-hides-endpoint-url.md` (create)

**Out of scope** (do NOT touch):

- The retry rules, the backoff, the HTTP-status error message, `withoutCredentials`.
- Any adapter file other than `adapters/shared.ts`.

## Git workflow

- You are already on branch `fix/send-failure-hides-endpoint-url` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/send-failure-hides-endpoint-url.md` with exactly this shape, the bump being `patch`:

  ```md
  ---
  'logixlysia': patch
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing test

Add a test that builds a transport with `createHttpTransport` (or the helper the neighbouring tests use) on the URL `https://logs.example.test/ingest?api-key=PLAN197SECRET`, with `retries: 0` and an `onError` hook, and a stubbed `fetch` that rejects with an error shaped like Bun's:

```ts
Object.assign(new TypeError('Unable to connect'), {
  code: 'ECONNREFUSED',
  path: 'https://logs.example.test/ingest?api-key=PLAN197SECRET'
})
```

Log one record and flush. Assert, using `inspect` from `node:util` on the error the hook received:

- the inspected text does not contain `PLAN197SECRET` and does not contain `logs.example.test`;
- `error.message` starts with `[logixlysia]`, names the transport, and contains `ECONNREFUSED`.

Add a second test with a Node-shaped rejection: `new TypeError('fetch failed', { cause: Object.assign(new Error('connect'), { code: 'ECONNRESET' }) })`. Assert the message contains `ECONNRESET`.

Add a third with no `onError`: capture `console.error` with `spyConsole` from `__tests__/_helpers/console.ts` and assert that no captured argument, inspected, contains `PLAN197SECRET`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts` (or the file you chose) → the new tests fail on the secret assertion.

### Step 2: Replace the raw error

In the `catch (fetchError)` of `attemptPost`, build the error to retry or rethrow with `transportError(input.name, ...)`:

- detail `request failed (<code>)` where `<code>` is the first string found among `fetchError.code`, `fetchError.cause.code` and `fetchError.name`; plain `request failed` when none is a string;
- no `cause`, because the cause is what carries the URL.

Read the properties defensively (the rejection may be any value). Put the code lookup in one small module-private function above `attemptPost`.

Then search the file for anything that inspects the thrown error's type, for example `grep -n "AbortError\|TimeoutError\|\.name ===" packages/logixlysia/src/adapters/shared.ts`. If product code depends on the original error's `name`, STOP.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters` → all pass. If an existing test asserted the raw `fetch` error (for example `toBe(networkError)` or the message `fetch failed`), change that assertion to the new message and list it in your report.

### Step 3: Record the control

In `SECURITY_MODEL.md`, under "Existing controls", add two list items in the list's existing style: credentials in an endpoint URL are sent as a Basic `Authorization` header and removed from the request URL; an error from a failed send never carries the endpoint URL.

**Verify**: `grep -n "endpoint URL" SECURITY_MODEL.md` → two matches.

### Step 4: Changeset and full check

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- Three new tests as in Step 1, next to the existing network-failure tests.
- Use `inspect` from `node:util`, not `JSON.stringify`: the leak was in non-enumerable-safe inspection output that `console.error` prints.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The three new tests pass; the first failed before Step 2
- [ ] `grep -n "cause: fetchError" packages/logixlysia/src/adapters/shared.ts` returns no matches
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- Product code (not a test) reads `name`, `code` or `cause` of the error thrown by `attemptPost`.
- More than three existing tests need their assertions changed.

## Maintenance notes

- The message deliberately has no URL at all, not a masked one: some backends put a secret in the path.
- If a later change wants the host in the message for diagnosis, it must go through `withoutCredentials` and still drop the path.
- A plan that adds a `status` to the HTTP-status error (for splitting a batch on 413) will touch the lines right below this `catch`.
