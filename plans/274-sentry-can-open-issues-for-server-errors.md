# Plan 274: The Sentry transport can open Issues for server errors, with `issues: true`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat fbede9d..HEAD -- packages/logixlysia/src/sentry.ts packages/logixlysia/__tests__/adapters/sentry.test.ts apps/docs/content/adapters/sentry.mdx apps/docs/content/adapters/overview.mdx` Anything that does not match the excerpts below is a STOP condition.

## Status

- **Priority**: P3
- **Effort**: M
- **Risk**: LOW (opt-in; default behavior unchanged)
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `fbede9d`, 2026-12-11 (first written at `b783328`; rebased after #835 added `user.id` to the Sentry log item)

## Why this matters

`createSentryTransport` sends only `log` envelope items, so Sentry users see logs in Explore → Logs but get no Issue, and no issue alert, when a route answers 500. To get one they must also install a Sentry SDK, which is what the transport exists to avoid. The Direction list has carried "Sentry issues from error records" for several passes (`plans/README.md:145`, `:380`). After this plan, `createSentryTransport({ issues: true })` also sends each server-error record as a Sentry error event, so it groups into an Issue with its stack trace; 4xx records never do.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/sentry.ts` — the transport. `envelope(entries)` (`:153-186`) builds one envelope: header `{ dsn, sent_at }`, one item header `{ content_type: 'application/vnd.sentry.items.log+json', item_count, type: 'log' }`, one payload `{ items }`. It is handed to `createHttpTransport({ body: envelope, ..., options: { ...options, maxEntriesPerRequest: options.maxEntriesPerRequest ?? 100 } })` (`:188-200`).
- `src/adapters/shared.ts` — `createHttpTransport` (`:1211`) wraps `createAdapterTransport` (`:1072`): one bounded queue (`createBatchQueue`, `:661`), `body(entries)` once per request, retry with backoff, `Retry-After` on 429, split on 413. It returns `{ close, flush, log, minLevel }`.
- What an HTTP error record carries: `src/logger/handle-http-error.ts:57` logs `{ error: safeError, message, status }`; `src/output/index.ts` `toRecordMeta` adds `request: { method, url, route? }`. `safeError` comes from `normalizeLoggedError` (`src/utils/error.ts`): `{ name, message, stack? , ... }`, and the stack is kept only when the error has no status below 500. `runJob` and `log.fork` failures go through the same path with status 500 (`src/index.ts`, `finishJob(..., SERVER_ERROR_STATUS, error)`). `log.error(err)` inside a request (`src/index.ts`, `getRequestScopedLogger`) logs the normalized error with no `status`.

**Sentry's envelope rules** (develop.sentry.dev/sdk/data-model/envelope-items/, read 2026-12-11): "SDKs MUST NOT combine different types of telemetry data in the same envelope", because "Relay enforces rate limits per data category". An `event` item "may occur at most once per Envelope", and its envelope header needs `event_id`. A `log` envelope holds at most one log item. Event, span and log items are capped at 1 MiB each.

So one envelope cannot carry the log batch and an event, and an event envelope carries one event. The queue in `shared.ts` stays as it is: the Sentry transport runs a **second** `createHttpTransport` for events, with `maxEntriesPerRequest: 1`, and fans records out to both. Each queue gets its own `Retry-After`, which matches Sentry rate-limiting errors and logs as separate categories.

## Design

- `issues?: boolean`, default `false`. Off: the transport is exactly what it is today.
- A record opens an Issue when its level is `ERROR`, `meta.error` is an object, and `meta.status` is not a number below 500. No status counts: that is `log.error(err)` inside a request, an exception the app chose to report. A 4xx never opens one.
- Event payload (develop.sentry.dev/sdk/data-model/event-payloads/): `event_id` (uuid4, 32 lowercase hex), `timestamp` (seconds), `platform: 'node'`, `level: 'error'`, `logger: 'logixlysia'`, `message: { formatted }` (the log body), `exception.values: [{ type: error.name, value: error.message, stacktrace? }]`, `environment`, `release`, `tags` (the `tags` option), `request: { method, url }`, `contexts.trace: { trace_id, span_id }` when the record has a valid trace id (a random span id when it has none), and `extra`: the record flattened, the same fields the log item already sends.
- Stack frames: parse V8-style lines (`at fn (file:line:col)` and `at file:line:col`, Bun and Node both print these), oldest first as Sentry wants. Frames under `node_modules` or `node:` are not `in_app`. When no line parses, the raw stack goes in `extra.stack`.
- `flush` and `close` wait for both queues. `onDropped`/`onError` are shared, so a dropped event is counted there too.

## Commands you will need

| Purpose | Command | Expected |
| --- | --- | --- |
| Install | `bun install` | exit 0 |
| Focused tests | `cd packages/logixlysia && bun test __tests__/adapters/sentry.test.ts` | all pass |
| API snapshots | `cd packages/logixlysia && bun test __tests__/api --update-snapshots` | only `issues` added |
| Everything | `bun run check` (repo root) | exit 0 |

## Scope

**In scope**: `src/sentry.ts`, `__tests__/adapters/sentry.test.ts`, `__tests__/api/__snapshots__/*` (refresh; expect no change, they list export names only), `apps/docs/content/adapters/sentry.mdx`, `apps/docs/content/adapters/overview.mdx` (the Sentry row), `.changeset/sentry-issues.md`.

**Out of scope**: `src/adapters/shared.ts` (no queue change), the log item's shape, `X-Sentry-Rate-Limits` parsing, a per-minute event cap.

## Steps

1. In `src/sentry.ts`, add `issues?: boolean` to `SentryTransportOptions`, an `opensIssue(level, meta)` predicate, a stack parser, and an `eventEnvelope(entry)` builder. When `issues` is on, build a second `createHttpTransport` with `body: ([entry]) => eventEnvelope(entry)` and `maxEntriesPerRequest: 1`, and return `{ close, flush, log, minLevel }` that sends to both. **Verify**: `bun run typecheck` exit 0.
2. Tests in `__tests__/adapters/sentry.test.ts`, on the built envelope bodies: a 500 record with a stack sends a log envelope and an event envelope (headers, `event_id` in the envelope header, exception type/value, frames oldest first, trace context, request); a 4xx, a WARNING, and an ERROR without `error` send no event; `issues` off sends no event; no status sends one; three errors send three event envelopes. **Verify**: focused tests pass; the event tests fail with `src/sentry.ts` from `fbede9d`.
3. Docs: an "Issues" section and the option row in `sentry.mdx`. Changeset, minor. Refresh API snapshots.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] `git diff --stat origin/main...HEAD` lists only the in-scope files

## STOP conditions

- `createHttpTransport` cannot take `maxEntriesPerRequest: 1` (validation refuses it).
- A test shows the log envelope changed when `issues` is off.

## Maintenance notes

- `close()` waits for both queues with `Promise.all`; under an aborted signal it rejects with the first queue's count only.
- A storm of 5xx sends one request per error, one at a time; the queue bound (`maxPendingBatches * maxBatchSize`) caps what waits and the rest are dropped as `queue-full`. Parsing `X-Sentry-Rate-Limits` per category is a follow-up if 429s show up.
