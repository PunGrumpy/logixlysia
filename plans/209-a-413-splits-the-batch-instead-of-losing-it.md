# Plan 209: An adapter that gets HTTP 413 splits the batch instead of losing it

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters/shared.test.ts apps/docs/content/adapters/overview.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: plans/197-failed-send-does-not-print-the-endpoint-url.md, plans/208-replayed-and-redacted-records-keep-the-time-they-were-logged.md (both edit `adapters/shared.ts`; they must be merged first)
- **Category**: bug
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

An adapter sends up to `maxEntriesPerRequest` records in one request, counted by entries, never by bytes. When the backend is slow, the queue grows and requests reach that maximum; a request of several megabytes then gets `413 Payload Too Large`. A 413 is not retried, so the whole batch is dropped and reported as `send-failed`. An earlier probe with the Datadog adapter sent 500 records of 12 KB each as one 6.2 MB request and lost all 500. Batches only get that large when the backend is already struggling, which is when losing them hurts most. After this plan a 413 makes the adapter send the two halves of the batch separately, and only a single record that is too large by itself is dropped.

## Current state

Everything is in `packages/logixlysia/src/adapters/shared.ts`.

The HTTP-status error, lines 481-496, at the end of `attemptPost`:

```ts
const body = await readErrorPreview(response)
const detail = sanitizeLogText(body.slice(0, ERROR_BODY_PREVIEW_LENGTH))
const httpError = new Error(
  `[logixlysia] ${input.name} transport: HTTP ${response.status}${
    detail ? ` — ${detail}` : ''
  }`
)
const retryable =
  response.status === HTTP_REQUEST_TIMEOUT ||
  response.status === HTTP_TOO_MANY_REQUESTS ||
  response.status >= HTTP_SERVER_ERROR_MIN
if (!retryable) {
  throw httpError
}
return retryOrRethrow(httpError, resolveRetryDelay(response, attempt))
```

The status constants are at lines 27-29 (`HTTP_REQUEST_TIMEOUT = 408`, `HTTP_TOO_MANY_REQUESTS = 429`, `HTTP_SERVER_ERROR_MIN = 500`).

What a send may return, lines 267-271:

```ts
export interface RejectedEntries {
  count: number
  /** The backend's own explanation, when it gave one. */
  detail?: string
}
```

The queue's handling of a send's result, lines 720-735 and 657-668: a send that resolves ends the batch as `delivered`, and a returned `RejectedEntries` is reported through `onDropped` with reason `rejected` and through the error reporter; a send that throws ends the whole batch as `failed`, reported as `send-failed` for every entry.

```ts
      const rejected = await input.send(batch.entries, {
        signal: closing.signal,
        sleep
      })
      endBatch(batch, { outcome: 'delivered', rejected: rejected || undefined })
    } catch (error) {
      if (endBatch(batch, { outcome: 'failed' })) {
```

The one place a batch becomes a request, in `createAdapterTransport`, lines 1052-1073:

```ts
const queue = createBatchQueue({
  flushIntervalMs,
  maxBatchSize,
  maxEntriesPerRequest,
  maxPendingBatches,
  name: input.name,
  onDropped: input.options.onDropped,
  onError: input.options.onError,
  send: (entries, { signal, sleep }) =>
    postWithRetry({
      body: input.body(entries),
      failureStatus,
      headers,
      name: input.name,
      rejected: input.rejected,
      retries,
      signal,
      sleep,
      timeout,
      url
    })
})
```

This plan changes that `send` and nothing in the queue.

Docs, `apps/docs/content/adapters/overview.mdx:57`: "**Retries** — network errors, `408`, `429`, and `5xx` responses retry with linear backoff (default 2 retries). Other `4xx` responses fail immediately."

Tests: `packages/logixlysia/__tests__/adapters/shared.test.ts`, with `stubFetch` from `__tests__/adapters/helpers.ts`. The stub can answer differently per call; read how existing tests script a sequence of responses and read the recorded request bodies.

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
- `packages/logixlysia/__tests__/adapters/shared.test.ts`
- `apps/docs/content/adapters/overview.mdx`
- `.changeset/split-batch-on-413.md` (create)

**Out of scope** (do NOT touch):

- `createBatchQueue`, `endBatch`, `takeBatch` and the queue's counters.
- Per-vendor byte limits, and any sizing of a request before it is sent.
- The set of retried statuses.
- Any adapter file.

## Git workflow

- You are already on branch `fix/split-batch-on-413` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/split-batch-on-413.md` with exactly this shape, the bump being `patch`:

  ```md
  ---
  'logixlysia': patch
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing tests

In `shared.test.ts`, with a transport from `createHttpTransport` whose `body` is `entries => JSON.stringify(entries.map(e => e.message))`, `retries: 0`, and `onDropped` and `onError` hooks recording their calls. Script the stubbed `fetch` to answer by the number of entries in the request body.

1. **Split delivers everything.** The stub answers 413 to any request with more than 2 entries and 200 otherwise. Log 8 records, flush. Assert: every one of the 8 messages appears in exactly one request that got 200; `onDropped` was not called; the flush resolved.
2. **One oversized record.** The stub answers 413 to any request whose body contains the message `big`, 200 otherwise. Log `a`, `big`, `b`, `c`, flush. Assert: `a`, `b` and `c` were each delivered in a 200 request; `onDropped` was called with `{ count: 1, reason: 'rejected' }` and never with `send-failed`; `onError` received an error whose message contains `413`.
3. **A single record that is too large.** One record, stub always 413. Assert the behaviour is what it is today: `onDropped` with `{ count: 1, reason: 'send-failed' }`.
4. **Another failure inside a split still fails the batch.** The stub answers 413 to the first request (4 entries), 200 to the first half, and 400 to the second half. Assert `onDropped` reports `send-failed` for the batch, as a 400 does today.
5. **Order.** In test 1, the delivered messages, read request by request in the order the requests were made, are in the order they were logged.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts` → tests 1, 2 and 5 fail; 3 passes; 4 fails or passes depending on today's counts, note which.

### Step 2: Let the status be read from the error

Give the HTTP-status error its status as a property so code can test it without parsing the message: build it with `Object.assign(new Error(...), { status: response.status })`. Add the constant `HTTP_PAYLOAD_TOO_LARGE = 413` beside the other status constants and a small module-private predicate that returns true for an `Error` whose `status` is that number.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters` → same results as after Step 1 (no behaviour change yet).

### Step 3: Split on 413

In `createAdapterTransport`, replace the inline `send` with a module-private async function that:

1. posts the entries as today;
2. on an error that is a 413: if there is one entry, behaves per the caller's mode below; otherwise sends the first half, then the second half, each through the same function, one after the other (order matters), and returns the combined `RejectedEntries` of the two halves (sum of the counts; keep one `detail`), or `undefined` when neither rejected anything;
3. rethrows any other error unchanged.

For a single entry that gets 413: when it is the whole original batch (no split has happened), rethrow, so a lone oversized record is reported as `send-failed` exactly as today. When it is reached inside a split, return `{ count: 1, detail: 'HTTP 413' }` so the rest of the batch still counts as delivered. The simplest shape is a boolean parameter saying whether a split has happened.

Do not catch the `signal` aborting as anything special: an aborted send throws, and that propagates.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters` → all pass, including every test that existed before.

### Step 4: Docs

In `overview.mdx`, extend the Retries bullet: a `413` is not retried as it is; the batch is split in half and each half is sent again, and a record too large by itself is dropped and reported through `onDropped` (`rejected`, or `send-failed` when it was alone).

**Verify**: `grep -n "413" apps/docs/content/adapters/overview.mdx` → one match in the Retries bullet.

### Step 5: Changeset and full check

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- The five tests of Step 1. Pattern: the existing retry and `onDropped` tests in `shared.test.ts`.
- No real timers: `retries: 0` keeps backoff out of these tests.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The five tests pass; 1, 2 and 5 failed before Step 3
- [ ] `git diff origin/main -- packages/logixlysia/src/adapters/shared.ts` shows no change inside `createBatchQueue`
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- The `send` closure in `createAdapterTransport` differs from the excerpt in more than the `fetch`-failure error (plan 197) and the timestamp argument of `log` (plan 208).
- Making test 2 pass requires changing `endBatch` or the queue's counters.
- An existing test asserts that a multi-entry 413 drops the whole batch as `send-failed`. Report it; do not delete it without saying so.

## Maintenance notes

- Worst case: if every record of an N-entry batch is too large, the adapter makes about 2N requests before giving up on all of them. That needs a backend rejecting every single record for size; it is bounded and not retried.
- A second fault during a split (a network error on one half after the other half was delivered) reports the whole batch as `send-failed`, so the drop count is too high in that case. No record is lost that would otherwise have been kept.
- If per-vendor byte caps are added later, they go before the request is built and make this path rarer; they do not replace it.
