# Plan 395: An adapter endpoint that redirects fails at once and says so

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/adapters/shared.ts`. A mismatch with the excerpts below is a STOP condition.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22b-395-a-redirect-fails-at-once`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

The adapters never follow a redirect, because a redirect could carry the API key to another host. They enforce it with `redirect: 'error'`, which makes `fetch` throw, and every thrown `fetch` is treated as a network failure and retried. An endpoint that answers 301 or 308 (an `http://` URL behind a proxy that upgrades to `https://`, a moved host) gets three requests per batch with a backoff between them, and then on Node the error reads `request failed (TypeError)`, the same text as a DNS or TLS failure. Measured at `ccd2e16`: `requests: 3` for one batch against a 308.

A second, separate fault in the same file: the JSDoc of `retries` says "408, 429 and 5xx responses". Since #905 the OTLP-based adapters (OTLP, HyperDX, PostHog Logs) retry only 408, 429, 502, 503 and 504, and they inherit this text, so an editor shows the wrong rule.

## Current state

`packages/logixlysia/src/adapters/shared.ts:538-556`:

```ts
response = await fetch(input.url, {
  body: input.body, headers: input.headers, method: 'POST',
  redirect: 'error',
  signal: ...
})
} catch (fetchError) {
  // The rejection and its cause can hold the full endpoint URL, query
  // string included, so neither travels with the error.
  const code = failureCode(fetchError)
  return retryOrRethrow(transportError(input.name, code ? `request failed (${code})` : 'request failed'), resolveRetryDelay(undefined, attempt))
}
```

Read the rest of that function for how a non-retryable HTTP status is turned into an error (`HTTP <status>`), and where the response body is cancelled. `:111-114` holds the `retries` JSDoc. The retry status list for the OTLP family is in `src/adapters/otlp-core.ts:~174`. Tests: `__tests__/adapters/shared.test.ts` (find the existing redirect test with `grep -n "redirect" __tests__/adapters/*.test.ts`), plan 031 added the original behaviour.

## Scope

In: `src/adapters/shared.ts`, `src/adapters/otlp-core.ts` only for a JSDoc override, the adapter tests, `apps/docs/content` only where a sentence about redirects or retries is now wrong, a changeset. Out: following redirects (never), the retry list itself, per-adapter files.

## Steps

1. Test first, red on `main`'s source: a local `Bun.serve` that answers 308 with a `Location`. One batch makes exactly one request, the reported error names the status and says redirects are not followed, and the `Location` value does not appear in it. Run it for 301, 302, 307 and 308.
2. Use `redirect: 'manual'` and treat a 3xx response as a failure that is not retried. Cancel the response body like the other failure paths do. Check what Bun 1.3, Bun 1.4 and Node 24 return for `redirect: 'manual'` (a real 3xx response, not an opaque one); if any runtime gives an opaque response with status 0, handle that as the same error and say so in the report.
3. Second commit (`docs(adapters): ...`): correct the `retries` JSDoc so each adapter's hover text states its own rule.

## Changeset (patch)

Say that an endpoint that redirects now fails after one request with an error that names the redirect, instead of three attempts and a network-failure message.

## Delivery

Follow the Delivery section of `plans/390-trace-and-span-ids-are-not-masked-as-cards.md`. It is the same for every plan in this set.
