# Plan 261: An adapter's delivery error names the HTTP status, not the backend's response text

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters/shared.test.ts packages/logixlysia/__tests__/adapters/flush-and-close.test.ts packages/logixlysia/__tests__/_helpers/clean-env.ts apps/docs/content/adapters/overview.mdx` Anything that does not match the excerpts below is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

When a backend answers a batch with a non-2xx status, every adapter builds its error as `[logixlysia] <name> transport: HTTP <status> — <first 200 characters of the response body>`. That error goes to the adapter's `onError`, to `config.onError` (sink `'transport'`), or to `console.error`. Some backends quote the request's credentials back in that body. The OpenTelemetry Collector's `bearertokenauth` extension did exactly this before contrib v0.149.0: an invalid token was answered with `scheme or token does not match: <the token the client sent>` (fixed upstream in open-telemetry/opentelemetry-collector-contrib#46271, "Redact bearer token from authentication error messages"). With a stale or wrong token, the OTLP adapter's own token then lands in stderr or an error monitor. The previous pass deferred this as the maintainer's call (`plans/README.md`, "A backend's response text is copied into the error an adapter reports"); the token echo is the new evidence that the default is unsafe.

After this plan the error says the adapter and the status only, `[logixlysia] OTLP transport: HTTP 401`. Setting `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS=1` in the process environment brings the 200-character preview back while you debug.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**The error built for a failed response**, `src/adapters/shared.ts:500-511`, inside `attemptPost`:

```ts
const body = await readErrorPreview(response)
const detail = sanitizeLogText(body.slice(0, ERROR_BODY_PREVIEW_LENGTH))
// Not enumerable, so the error a user's onError or stderr sees is unchanged.
const httpError = Object.defineProperty(
  new Error(
    `[logixlysia] ${input.name} transport: HTTP ${response.status}${
      detail ? ` — ${detail}` : ''
    }`
  ),
  'status',
  { value: response.status }
)
```

`readErrorPreview` (`src/adapters/shared.ts:348-362`) reads at most `ERROR_BODY_MAX_READ` (1024) bytes and then cancels the reader, so the connection is released; plan 079 added that bound. `sanitizeLogText` strips control characters; it does not redact. `postWithRetry` has one caller, `createHttpTransport` (`src/adapters/shared.ts:1169`), so every adapter (OTLP, HyperDX, Axiom, Datadog, Loki, Better Stack, ClickHouse, PostHog, Sentry, `createHttpTransport`) goes through this line.

**Environment variables** are read through `envString` (`src/adapters/shared.ts:171-174`), which treats an empty value as unset:

```ts
export const envString = (name: string): string | undefined => {
  const value = process.env[name]
  return value && value.length > 0 ? value : undefined
}
```

**Test preload**, `__tests__/_helpers/clean-env.ts`, deletes `FORCE_COLOR` and `NO_COLOR` so a developer's shell cannot change results.

**Tests that assert the body is in the message:**

- `__tests__/adapters/shared.test.ts:868-908`, "keeps the preview of an error body when the stream fails after 1 KB": expects `` `HTTP 400 — ${body.slice(0, 200)}` ``.
- `__tests__/adapters/shared.test.ts:850-866`, "sanitizes escape sequences out of the response body preview": expects no `\u001B` (passes trivially once the body is gone).
- `__tests__/adapters/flush-and-close.test.ts:172-174`: expects `new Error('[logixlysia] Test transport: HTTP 401 — bad key')`.

**Docs.** `apps/docs/content/adapters/overview.mdx:62`, the "Endpoint safety" bullet, already says a network failure's error never carries the endpoint URL. Delivery errors are described nowhere else.

### Why an environment variable and not an option

- An option (`errorBody?: boolean` on `BatchTransportOptions`) is a public type on every adapter, an API snapshot change, and a row in every adapter's option table, for a switch that is only useful while someone is diagnosing a rejected request.
- The person debugging a 4xx in a deployed app can set an environment variable without a code change or a release; an option has to be written, shipped and then removed again, and a forgotten `errorBody: true` stays in the code.
- It is read where the error is built, once per failed response, so nothing is threaded through `createHttpTransport`. The library already reads its configuration from the environment (`OTEL_SERVICE_NAME`, `DD_API_KEY`, `LOKI_URL` and others through `envString`).
- Only the value `1` turns it on. Any other value, `true` included, leaves the body out, which is the safe side.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install` | exit 0 |
| Focused tests | `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts __tests__/adapters/flush-and-close.test.ts` | all pass |
| Full gate | `bun run check` (worktree root) | exit 0 |

## Scope

**In scope:**

- `packages/logixlysia/src/adapters/shared.ts`
- `packages/logixlysia/__tests__/adapters/shared.test.ts`
- `packages/logixlysia/__tests__/adapters/flush-and-close.test.ts`
- `packages/logixlysia/__tests__/_helpers/clean-env.ts`
- `apps/docs/content/adapters/overview.mdx`
- `.changeset/adapter-errors-omit-the-backend-body.md` (create)

**Out of scope:**

- `readRejected`'s `detail` (`src/adapters/shared.ts:404-436`): the explanation a backend gives in a successful partial-success answer. It is a structured message about rejected records, not an authentication answer, and the docs promise it reaches `onError` (`overview.mdx:94`).
- The 1 KB read bound and the read-then-cancel of the body: keep them, so the connection is released exactly as today.
- Any new option on `BatchTransportOptions` or `HttpTransportInput`; no public type changes.

## Git workflow

- Branch: `improve/p19-261-adapter-errors-omit-the-backend-body`.
- Commits like `fix(adapters): ...` and `docs(adapters): ...`. No AI attribution.

## Steps

### Step 1: Leave the body out unless the debug variable is `1`

In `src/adapters/shared.ts`, keep `const body = await readErrorPreview(response)` (it still drains up to 1 KB and cancels), and build `detail` only when `envString('LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS') === '1'`; otherwise `detail` is `''`. Add a one-line comment saying why: some backends echo the request's credentials in an error body. Name the variable in a module constant next to `ERROR_BODY_PREVIEW_LENGTH`.

**Verify**: `grep -n "LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS" packages/logixlysia/src/adapters/shared.ts` → one line.

### Step 2: Tests

- In `__tests__/_helpers/clean-env.ts`, delete `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS` with the others.
- In `__tests__/adapters/shared.test.ts`, add a test: a 401 whose body is `Bearer <a fake token>` rejects with exactly `[logixlysia] Test transport: HTTP 401`, and the message does not contain the token.
- Make the two body-preview tests set `process.env.LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS = '1'` and delete it in `finally`; their assertions stay.
- Add a test that a value other than `1` (`'true'`) still leaves the body out.
- In `__tests__/adapters/flush-and-close.test.ts:173`, expect `[logixlysia] Test transport: HTTP 401`.

**Verify**: the focused test command → all pass. With only the src change reverted, the new default test fails.

### Step 3: Changeset and docs

- `.changeset/adapter-errors-omit-the-backend-body.md`, `'logixlysia': patch`: the error now names the status only, why, and the variable.
- `apps/docs/content/adapters/overview.mdx`, the "Endpoint safety" bullet: a failed response is reported as `[logixlysia] <adapter> transport: HTTP <status>` without the response body, because some backends quote the request's credentials in it; `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS=1` adds the first 200 characters of the body, escape sequences removed.

**Verify**: `bun run check` → exit 0.

## Test plan

New tests in `__tests__/adapters/shared.test.ts`, modelled on "does not retry non-retryable 4xx responses": the default omits a token-bearing body; a non-`1` value omits it; the existing preview tests run with the variable on.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] `grep -rn "HTTP 401 — bad key" packages/logixlysia/__tests__` returns nothing
- [ ] `git diff --stat origin/main...HEAD` lists only the in-scope files

## STOP conditions

- `attemptPost` no longer builds the error from `readErrorPreview` as excerpted.
- A test outside the three named above asserts on response body text in a delivery error and the fix is not a one-line expectation change.
- `bun run check` fails twice for a reason unrelated to this change.

## Maintenance notes

- A reviewer should check the body is still read and cancelled when the variable is off, so a keep-alive connection is not left half-read.
- `readRejected`'s detail still carries backend text by design; revisit if a backend is found to echo credentials in a partial-success answer.
