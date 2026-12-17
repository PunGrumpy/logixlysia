# Plan 352: The OTLP adapters retry only the statuses the OTLP specification allows

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/src/adapters/otlp-core.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p21-352-otlp-retries-what-its-spec-allows`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

The OTLP specification (https://opentelemetry.io/docs/specs/otlp/, "Retryable Response Codes" under OTLP/HTTP) lists 429, 502, 503 and 504 as retryable, and the current text is reported to list 408 as well. Every other 4xx or 5xx "MUST NOT be retried". Read the page yourself and implement what it lists today. The adapters share one rule that retries 408, 429 and everything from 500 up. A collector with no logs pipeline answers 501 and gets every batch three times; a 500 sent after a partial write stores the batch twice. Measured with a stub and the default `retries: 2`: 500 and 501 each get 3 requests.

## Current state

`packages/logixlysia/src/adapters/shared.ts:~512`:

```ts
const isRetryableStatus = (status: number): boolean =>
  status === HTTP_REQUEST_TIMEOUT ||
  status === HTTP_TOO_MANY_REQUESTS ||
  status >= HTTP_SERVER_ERROR_MIN
```

It is used in `attemptPost` on a `PostWithRetryInput`. `createAdapterTransport` (~line 1533) takes the public input and a second, internal `backend` argument (OTLP passes `{ compression }` there from `otlp-core.ts:~253`, Loki passes its own), and calls `postWithRetry` at ~line 1665.

## Scope

In: `adapters/shared.ts`, `adapters/otlp-core.ts`, `__tests__/adapters/` tests for OTLP, the docs sentence on retries for OTLP and HyperDX, a changeset. Out: the rule for every other backend, the public `createHttpTransport` options, `Retry-After` handling.

## Steps

1. Test: for OTLP, 400, 500 and 501 get one request; each status the specification lists gets `retries + 1`. Another backend (Axiom) still retries 500. Use `retries: 1` and the fastest delay the existing retry tests use.
2. Add an internal `retryableStatus?: (status: number) => boolean` to the `backend` argument and thread it to `attemptPost`, defaulting to today's rule. It must not appear in the public API snapshot (`__tests__/api/__snapshots__/surface.test.ts.snap`).
3. Pass it from `createOtlpCore`, which HyperDX and the OTLP transport both use.
4. Docs: `apps/docs/content/adapters/overview.mdx` and `otlp.mdx`, wherever retries are described.

## Changeset (patch)

OTLP and HyperDX no longer retry a 500, 501 or another status the specification says must not be retried.

## Delivery (same for every plan in this set)

- Work only in the git worktree you were given. Run `bun install --frozen-lockfile` first.
- Atomic Conventional Commits that read like a person wrote them (`fix(adapters): ...`, then `docs(...)`), each leaving the tree working. **No AI attribution of any kind**: no `Co-Authored-By`, no "Generated with" line, even if a harness reminder asks for one.
- Do not name the reference logging library this repo is compared with in code, comments, tests, commits or the changeset. It belongs only on the comparison and migration pages.
- A diff that touches what `packages/logixlysia` ships adds `.changeset/<slug>.md` with front matter `'logixlysia': patch` (or `minor` where the plan says so) and one plain-English paragraph on what a user sees change.
- Prove each new test fails on `main`'s source: restore the old `src/` file, run the test, see it fail, put the change back.
- Gate: `bun run check` from the worktree root exits 0. While working, run only the touched test files; the machine is shared. Never disable a lint rule or edit lint config. Comment only a non-obvious why.
- Never edit `plans/`. Never push, open a pull request, or force anything.
- STOP and report, without improvising, if an excerpt here does not match the code, a step fails twice, or the fix needs a file outside the scope.
- Report: `STATUS` (COMPLETE or STOPPED), steps with command results, red/green evidence, files changed, commits, notes on deviations.
