# Plan 285: Loki reports only the lines it rejected when it stored the rest of a push

> **Numbering**: this plan was written before the second set was renumbered. 255 is a draft that the first set's plan 261 (`plans/261-adapter-errors-omit-the-backend-body.md`) replaced. 261 merged first and adds no `previewOf`, so the executor followed the live code there. 264 is plan 284.

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/src/loki.ts packages/logixlysia/__tests__/adapters/loki.test.ts apps/docs/content/adapters/loki.mdx apps/docs/content/adapters/overview.mdx` This plan depends on plan 255, so `shared.ts` and `overview.mdx` are expected to have changed: `attemptPost` should now call `previewOf(body, input.headers)`, and `readRejected` should take a third `headers` parameter and call `previewOf(result.detail, headers)`. Any other difference from the "Current state" excerpts is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: plans/255-mask-credentials-in-adapter-error-previews.md (adds `previewOf` in the same lines)
- **Category**: bug
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

When a push to Loki holds a few invalid lines (a line over `max_line_size`, a timestamp older than `reject_old_samples_max_age` or too far in the future), Loki's distributor drops those lines, writes every valid line, and answers `400` with one message per dropped line. The adapter takes any `400` as "nothing stored": it rejects `flush()`, and reports the whole batch to `onDropped` as `send-failed`. The auditor's probe sent 99 good lines and 1 oversized line to a stand-in server that behaves this way: it stored 99, and the adapter reported `onDropped({ count: 100, reason: 'send-failed' })` and rejected `flush()`. Alerts built on `onDropped` fire for 100 lost lines when 1 was lost.

After this plan, the Loki adapter reads such a `400` body, counts the lines Loki says it dropped, and reports the batch as delivered with that many `rejected`, the same path the Axiom and OTLP adapters already use for a partial success. A `400` body it does not fully recognise keeps today's behaviour.

## What Loki sends (verified in Loki's source)

Read at `grafana/loki` tags `v2.9.0` and `v3.7.9`, and on `main`:

- `pkg/distributor/distributor.go`: each invalid entry adds one error to a `util.GroupedErrors`; the valid streams are written; then the push returns `httpgrpc.Errorf(http.StatusBadRequest, "%s", validationErrors.Error())` together with a successful write (`return &logproto.PushResponse{}, validationErr`, v3.7.9 line 929). If no entry was valid, it returns the same `400` without writing.
- `pkg/util/errors.go` (`GroupedErrors.Error()`): groups identical messages; joins groups with `"; "`; prefixes a group with `"%d errors like: "` when there is more than one distinct message or the group has more than one member. A single error is the bare message.
- `pkg/validation/validate.go`, the per-entry messages (same text in v2.9.0 and v3.7.9, except v2.9.0 writes `Max` with a capital M):
  - `max entry size '%d' bytes exceeded for stream '%s' while adding an entry with length '%d' bytes`
  - `entry for stream '%s' has timestamp too old: %v, oldest acceptable timestamp is: %v`
  - `entry for stream '%s' has timestamp too new: %v`
- Label and stream-level errors (`error parsing labels ...`, `missing required labels ...`, too many label names) are added once per stream, not per entry, so they cannot be counted as lines. Those keep today's behaviour.
- Loki before 2.9 returned only the last validation error, so one bare message could stand for several dropped lines. Loki 2.8 is from 2023 and out of support; the docs change below says the count assumes Loki 2.9 or later.
- The ingester's `total ignored: N out of M for stream: ...` message (`pkg/ingester/stream.go`) describes only the last stream of a push (`pkg/ingester/instance.go` says so), and this adapter sends one stream per level and service. It cannot give a safe count, so it is not parsed. With Loki's default unordered writes it is rare anyway.

Examples of bodies the parser must count:

```
max entry size '262144' bytes exceeded for stream '{level="INFO", service_name="api"}' while adding an entry with length '300000' bytes
```

→ 1

```
2 errors like: entry for stream '{level="INFO", service_name="api"}' has timestamp too old: 2020-01-01 00:00:00 +0000 UTC, oldest acceptable timestamp is: 2026-12-04 00:00:00 +0000 UTC; 1 errors like: entry for stream '{level="ERROR", service_name="api"}' has timestamp too new: 2027-01-01 00:00:00 +0000 UTC
```

→ 3

Bodies that must keep today's behaviour (batch fails as `send-failed`): `error parsing labels '{level=}' with error: ...`; any body where one `"; "`-separated part is not one of the three per-entry messages; any status other than `400`.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/loki.ts` — the Loki transport. It calls `createAdapterTransport` (lines 163-172) with `HTTP_INGESTION_BLOCKED` (`260`, line 18) as the 2xx status that means "nothing stored".
- `src/adapters/shared.ts` — `RejectedEntries` (line 267), `PostWithRetryInput` (line 273), `readWholeBody` (line 385, reads up to 1 MiB, `undefined` past that), `readRejected` (line 403), `attemptPost` (line 453), `postSplittingOn413` (line 535, already bounds a returned count by the part size), `createBatchQueue`'s `reportRejected` (bounds the count by the batch size and calls `onDropped(..., 'rejected')` and `onError`), `createAdapterTransport` (line 1066).
- `__tests__/adapters/loki.test.ts` — Loki tests; `'fails the batch when Loki answers 260 because ingestion is blocked'` (line 440) is the shape to follow.
- `apps/docs/content/adapters/loki.mdx:100-106` — Troubleshooting; `apps/docs/content/adapters/overview.mdx:94` — the `onDropped` reasons.

`src/loki.ts:163-172`:

```ts
return createAdapterTransport(
  {
    body,
    headers,
    name: 'Loki',
    options,
    url
  },
  HTTP_INGESTION_BLOCKED
)
```

`src/adapters/shared.ts:1066-1078` (the signature, only caller is `loki.ts`; it is not exported from any public entry):

```ts
export const createAdapterTransport = (
  input: HttpTransportInput,
  failureStatus?: number
): AdapterTransport => {
```

and its `send` (lines 1165-1183):

```ts
send: (entries, { signal, sleep }) =>
  postSplittingOn413(
    entries,
    part =>
      postWithRetry({
        body: input.body(part),
        failureStatus,
        headers,
        name: input.name,
        rejected: input.rejected,
        retries,
        signal,
        sleep,
        timeout,
        url
      }),
    false
  )
```

`readRejected`, `src/adapters/shared.ts:403-433`, after plan 255 (the last lines call `previewOf`):

```ts
const readRejected = async (
  response: Response,
  hook: NonNullable<PostWithRetryInput['rejected']>
  headers: Record<string, string>
): Promise<RejectedEntries | undefined> => {
  const text = await readWholeBody(response)
  if (text === undefined) {
    return
  }
  let result: RejectedEntries | undefined
  try {
    result = hook(JSON.parse(text))
  } catch {
    return
  }
  const count = result?.count
  if (
    !(
      result &&
      typeof count === 'number' &&
      Number.isInteger(count) &&
      count > 0
    )
  ) {
    return
  }
  return typeof result.detail === 'string'
    ? { count, detail: previewOf(result.detail, headers) }
    : { count }
}
```

The non-2xx branch of `attemptPost`, after plan 255 (`src/adapters/shared.ts:500` onward):

```ts
  const body = await readErrorPreview(response)
  const detail = previewOf(body, input.headers)
  // Not enumerable, so the error a user's onError or stderr sees is unchanged.
  const httpError = Object.defineProperty( ... 'status', { value: response.status })
  const retryable = ...
  if (!retryable) {
    throw httpError
  }
  return retryOrRethrow(httpError, resolveRetryDelay(response, attempt))
```

`readErrorPreview` reads at most 1 KB. A Loki body with several grouped messages, each quoting its stream's labels, is easily longer, so the Loki path must read the whole body (`readWholeBody`) before parsing.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Loki tests | `cd packages/logixlysia && bun test __tests__/adapters/loki.test.ts` | all pass |
| All adapter tests | `cd packages/logixlysia && bun test __tests__/adapters` | all pass |
| API snapshots | `cd packages/logixlysia && bun run build && bun test __tests__/api` | all pass |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 |

## Scope

**In scope**:

- `packages/logixlysia/src/adapters/shared.ts`
- `packages/logixlysia/src/loki.ts`
- `packages/logixlysia/__tests__/adapters/loki.test.ts`
- `apps/docs/content/adapters/loki.mdx`
- `apps/docs/content/adapters/overview.mdx`
- `.changeset/loki-counts-rejected-lines.md` (create)

**Out of scope**:

- `HttpTransportInput` and `createHttpTransport`: no public option. A custom transport named `Loki` keeps today's behaviour.
- Parsing the ingester's `total ignored` message, or any `429` body. A `429` keeps retrying as today.
- The 413 split path.
- Other adapters.

## Git workflow

- Branch `improve/p19b-285-loki-partial-writes` from `origin/main` (after plan 255 merged).
- Conventional Commits, no attribution trailers of any kind. Subject example: `fix(loki): count only the lines Loki dropped from a partly stored push`. The body names the Loki behaviour (valid streams written, `400` lists the dropped entries).
- The failing tests land with the fix or before it.
- No mention of AI, agents, assistants, plans or plan numbers anywhere.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do not push, do not open a pull request, do not edit `plans/`.

## Steps

### Step 1: Write the failing tests

In `__tests__/adapters/loki.test.ts`, inside `describe('logixlysia/loki', ...)`, next to the `260` test (line 440) and in its shape (`stubEnv(CLEAR_ENV)`, `stubFetch([...])`, `onDropped` and `onError` mocks, `createLokiTransport({ maxBatchSize: 10, onDropped, onError, retries: 1, url: 'http://loki:3100' })`):

1. `'a 400 that lists one dropped line reports one rejected entry'` — log 3 entries; stub `{ status: 400, body: "max entry size '262144' bytes exceeded for stream '{level=\"INFO\", service_name=\"logixlysia\"}' while adding an entry with length '300000' bytes\n" }`. Expect `await transport.flush()` to resolve, 1 fetch call, `onDropped.mock.calls` to equal `[[{ count: 1, reason: 'rejected' }]]`, and the `onError` message to contain `rejected 1 of 3`.
2. `'grouped 400 messages are summed'` — log 5 entries; the two-group body from "What Loki sends" (2 too old, 1 too new). Expect `[[{ count: 3, reason: 'rejected' }]]` and `flush()` resolved.
3. `'v2.9 capitalised message is counted too'` — body starting `Max entry size '...`. Expect count 1.
4. `'a count above the batch is bounded by the batch'` — log 2 entries; body `9 errors like: entry for stream '{level="INFO"}' has timestamp too new: 2027-01-01 00:00:00 +0000 UTC`. Expect `[[{ count: 2, reason: 'rejected' }]]`.
5. `'a 400 with a label error still fails the batch'` — log 2; body `error parsing labels '{level=}' with error: 1:8: parse error`. Expect `flush()` to reject with `HTTP 400`, `onDropped` `[[{ count: 2, reason: 'send-failed' }]]`.
6. `'one unknown part makes the whole body unknown'` — log 2; body `1 errors like: entry for stream '{level="INFO"}' has timestamp too new: 2027-01-01 00:00:00 +0000 UTC; 1 errors like: error parsing labels '{x=}' with error: bad`. Expect the `send-failed` behaviour of test 5.
7. `'a custom HTTP transport named Loki still fails on a 400'` — modelled on `'a custom HTTP transport named Loki still treats 260 as success'` (line 465): `createHttpTransport({ name: 'Loki', ... })` answering the body of test 1 with `400` → `flush()` rejects with `HTTP 400`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/loki.test.ts` → tests 1 to 4 fail (today they reject with `HTTP 400`); 5, 6 and 7 pass.

### Step 2: Let a built-in adapter read a failed answer

In `src/adapters/shared.ts`:

1. Factor the validation at the end of `readRejected` into a helper both paths use:

   ```ts
   /** What `read` says was rejected, when it is a positive whole count; a throw counts as nothing. */
   const checkedRejected = (
     read: () => RejectedEntries | undefined,
     headers: Record<string, string>
   ): RejectedEntries | undefined => {
     let result: RejectedEntries | undefined
     try {
       result = read()
     } catch {
       return
     }
     // ...the existing count checks and the `previewOf(result.detail, headers)` return, moved here unchanged
   }
   ```

   `readRejected` becomes: read the whole body; `undefined` → return; else `return checkedRejected(() => hook(JSON.parse(text)), headers)`.

2. Add to `PostWithRetryInput` (keep members sorted alphabetically as the interface is):

   ```ts
   /**
    * Reads a failed response's whole body for entries a backend dropped from
    * a push it otherwise stored. A count means the batch was delivered with
    * that many rejected; `undefined` fails it as before.
    */
   partial?: (status: number, body: string) => RejectedEntries | undefined
   ```

3. In `attemptPost`'s non-2xx branch, replace `const body = await readErrorPreview(response)` with:

   ```ts
   let body: string
   if (input.partial) {
     const whole = await readWholeBody(response)
     const partial = input.partial
     const rejected =
       whole === undefined
         ? undefined
         : checkedRejected(() => partial(response.status, whole), input.headers)
     if (rejected) {
       return rejected
     }
     body = whole ?? ''
   } else {
     body = await readErrorPreview(response)
   }
   ```

   The rest of the branch (`previewOf(body, input.headers)`, the error, the retry decision) stays as it is.

4. Change `createAdapterTransport`'s second parameter to an object, and pass `partial` through:

   ```ts
   export const createAdapterTransport = (
     input: HttpTransportInput,
     backend: {
       /** A 2xx status that means the backend stored none of the batch. */
       failureStatus?: number
       partial?: PostWithRetryInput['partial']
     } = {}
   ): AdapterTransport => {
   ```

   In `send`, use `failureStatus: backend.failureStatus` and `partial: backend.partial`. Update the JSDoc above `createAdapterTransport` (lines 1061-1065) to mention both. `createHttpTransport` (line 1194) still calls `createAdapterTransport(input)` and so passes neither.

**Verify**: `bun run typecheck` → one error, in `src/loki.ts` (the old positional argument). Fixed in Step 3.

### Step 3: Parse Loki's answer

In `src/loki.ts`:

1. Add the parser above `createLokiTransport`. Target shape:

   ```ts
   const HTTP_BAD_REQUEST = 400
   // One per dropped entry: Loki's line-too-long and timestamp-range messages.
   // Label errors name a whole stream, so a body with one cannot be counted.
   const DROPPED_ENTRY =
     /^(?:(?<count>\d+) errors like: )?(?:max entry size '\d+' bytes exceeded for stream |entry for stream '.*' has timestamp too (?:old|new): )/isu

   /**
    * The entries Loki dropped from a push it stored the rest of: its
    * distributor answers 400 with one message per dropped entry, grouped as
    * `<n> errors like: <message>` and joined with `; `.
    */
   const droppedEntries = (
     status: number,
     body: string
   ): RejectedEntries | undefined => {
     if (status !== HTTP_BAD_REQUEST) {
       return
     }
     let count = 0
     for (const part of body.trim().split('; ')) {
       const match = DROPPED_ENTRY.exec(part)
       if (!match) {
         return
       }
       count +=
         match.groups?.count === undefined ? 1 : Number(match.groups.count)
     }
     return { count, detail: body }
   }
   ```

   Import `RejectedEntries` as a type from `./adapters/shared`. If the linter objects to the regex (for example a performance or `u`-flag rule), rewrite it to satisfy the rule; never disable it. `detail` goes through `previewOf` inside `checkedRejected`, so it is masked and cut to 200 characters there.

2. Change the call at lines 163-172 to `createAdapterTransport({ body, headers, name: 'Loki', options, url }, { failureStatus: HTTP_INGESTION_BLOCKED, partial: droppedEntries })`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/loki.test.ts` → all pass, including the 7 new tests and the `260` test. Then `cd packages/logixlysia && bun test __tests__/adapters` → all pass.

### Step 4: API snapshots

**Verify**: `cd packages/logixlysia && bun run build && bun test __tests__/api` → pass. If a declarations snapshot fails only because `createAdapterTransport` or `PostWithRetryInput` changed in a bundled chunk, update it with `bun test --update-snapshots __tests__/api` and check the diff names nothing else. If a public name (`HttpTransportInput`, `createHttpTransport`, `createLokiTransport`, `LokiTransportOptions`) changed, STOP.

### Step 5: Docs and changeset

`apps/docs/content/adapters/loki.mdx`, Troubleshooting (line 103): replace the `400` bullet with: "**`400` with "timestamp too old", "timestamp too new" or "max entry size"** — Loki stored the rest of the push and dropped those lines. The transport counts them from the response (Loki 2.9 or later lists each one), reports that count to `onDropped` as `rejected` and the message to `onError`, and does not fail the batch or `flush()`. Check the server clock for timestamp errors. Any other `400`, such as a label error, fails the whole batch as `send-failed`."

`apps/docs/content/adapters/overview.mdx:94`: in the `'rejected'` clause, after "the OTLP, HyperDX and Axiom adapters and the PostHog Logs transport read this", add "; the Loki adapter counts the lines a `400` says Loki dropped from a push it otherwise stored". Keep the sentence grammatical.

Create `.changeset/loki-counts-rejected-lines.md`:

```md
---
'logixlysia': patch
---

When Loki stores most of a push and answers `400` for some of its lines (a line over `max_line_size`, or a timestamp too old or too new), the Loki transport now reports only those lines, as `onDropped({ count, reason: 'rejected' })` with Loki's message on `onError`, and `flush()` resolves. Before, it reported the whole batch as `send-failed` and rejected `flush()`, though Loki had stored the rest. Other `400` answers, such as label errors, still fail the batch. The count assumes Loki 2.9 or later.
```

**Verify**: `bun run format && bun run lint` → exit 0.

### Last step: full checks

**Verify**: `bun run check` → exit 0.

## Test plan

- Seven new tests in `__tests__/adapters/loki.test.ts` (Step 1): one bare message, grouped messages, the v2.9 capital, a count bounded by the batch, a label error, a mixed body, a custom transport named Loki.
- Existing `260` tests and all `__tests__/adapters/shared.test.ts` `rejected` tests keep passing (they exercise `checkedRejected` through `readRejected`).

## Done criteria

- [ ] `grep -n "partial" packages/logixlysia/src/adapters/shared.ts` shows the `PostWithRetryInput` member, the `attemptPost` branch and the `createAdapterTransport` pass-through
- [ ] `grep -n "droppedEntries" packages/logixlysia/src/loki.ts` prints 2 lines
- [ ] `cd packages/logixlysia && bun test __tests__/adapters` reports 0 fail
- [ ] `.changeset/loki-counts-rejected-lines.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files (plus updated `__tests__/api/__snapshots__/*` only if Step 4 allowed it)
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

- `previewOf` does not exist in `src/adapters/shared.ts` (plan 255 has not merged).
- The excerpts in "Current state" do not match the live code beyond the plan-255 changes.
- The message texts in `pkg/validation/validate.go` at the latest `grafana/loki` release differ from the three quoted under "What Loki sends" (check `https://raw.githubusercontent.com/grafana/loki/<latest tag>/pkg/validation/validate.go`), or `GroupedErrors.Error()` in `pkg/util/errors.go` no longer uses `"%d errors like: "` and `"; "`.
- The fix seems to need a public option on `HttpTransportInput`.
- An existing `rejected` test in `__tests__/adapters/shared.test.ts` changes outcome after the `checkedRejected` refactor.
- A step's verification fails twice after a reasonable fix attempt.

## Maintenance notes

- If Loki changes its per-entry messages, the parser stops matching and the transport falls back to today's `send-failed`: over-reporting, never under-reporting on current Loki.
- On Loki older than 2.9 a bare message may stand for several dropped lines; the count can then be low. Documented in the changeset and docs.
- Plan 264 also edits `attemptPost` (the retry branch below this one). The two changes are in different lines; whichever merges second rebases.
- A reviewer should check that `partial` runs only for the Loki adapter, and that an unrecognised `400` body still fails the batch.
