# Plan 315: A Datadog record over 1 MB is trimmed to fit, and the trim is reported

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- packages/logixlysia/src/datadog.ts packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters/datadog.test.ts apps/docs/content/adapters/datadog.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW (only a record whose JSON is over 1,000,000 bytes changes)
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

Datadog's v2 logs intake accepts a log larger than 1 MB, answers 2xx, and then truncates or drops it. Its documentation says so in as many words (https://docs.datadoghq.com/api/latest/logs/send-logs, section "Send logs", read 2026-12-15): "The API accepts a log larger than 1MB and returns a 2xx status code, but Datadog can truncate or drop the log: Datadog truncates the log at 1MB. If the log is still too large after processing, Datadog drops it." The same page lists the limits: "Maximum size for a single log: 1MB", "Maximum content size per payload (uncompressed): 5MB", "Maximum array size if sending multiple logs in an array: 1000 entries".

The Datadog adapter spreads the whole record into each event with no size check, so a record with a large error stack or a large `mergeContext` value is cut by Datadog into broken JSON and its attributes are lost. Because the response is 2xx, neither `onDropped` nor `onError` fires, and users who watch those hooks to answer "are we losing logs?" see nothing. An earlier pass deferred this as "Datadog rejects a record over 1 MB" (`plans/README.md:134`); the deferral assumed a visible rejection, and the vendor's page says the opposite.

After this plan the adapter keeps each event at or under 1,000,000 bytes of JSON. It removes the largest fields first, names the removed fields in the event under `logixlysiaTrimmedFields`, cuts the message only when removing fields was not enough, and reports each trimmed record once through `onError` (or stderr, rate-limited, when there is no `onError`). No record is dropped by the adapter.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**The adapter**, `src/datadog.ts` (194 lines). Imports at `:1-17`; the event builder and the transport at `:148-191`:

```ts
// src/datadog.ts:148-191
const toEvent = (entry: LogEntry): Record<string, unknown> => {
  const event: Record<string, unknown> = {
    ...entry.meta,
    ddsource: source,
    message: defaultBody(entry),
    service: configuredService ?? recordService(entry) ?? DEFAULT_SOURCE,
    status: entry.level.toLowerCase(),
    timestamp: entry.timestamp.toISOString()
  }
  const { spanId, traceId } = traceIds(entry.meta)
  if (traceId) {
    event.trace_id = traceId
    if (spanId) {
      event.span_id = spanId
    } else {
      delete event.span_id
    }
  }
  if (ddtags) {
    event.ddtags = ddtags
  }
  if (hostname) {
    event.hostname = hostname
  }
  if (typeof entry.meta.status === 'number') {
    event.http = { status_code: entry.meta.status }
  }
  const userId = idValue(getPath(entry.meta, USER_ID_PATH))
  if (userId !== undefined && event.usr === undefined) {
    event.usr = { id: userId }
  }
  return event
}

return createHttpTransport({
  body: entries => stringifyForLog(entries.map(toEvent)),
  headers: {
    'Content-Type': 'application/json',
    'DD-API-KEY': apiKey
  },
  name: 'Datadog',
  options,
  url: `https://http-intake.logs.${site}/api/v2/logs`
})
```

**How `body` is called**, `src/adapters/shared.ts:1416-1421`: "Turns one batch into the request body. It runs once per request, and a throw fails that request and reports its entries as `send-failed`." The queue calls it once per request part, and again for each half when the backend answers 413 and the batch is split (`postSplittingOn413`, `:607-643`). Retries reuse the body string. So a check inside `body` can run twice for one entry after a 413; the plan caches per entry to report once.

**The reporter**, `src/adapters/shared.ts:704-728`, is not exported today:

```ts
const createQueueReporter = (
  name: string,
  onError?: (error: unknown) => void
): ((error: unknown) => boolean) => {
  let lastReportedAt = 0

  return error => {
    if (onError) {
      try {
        onError(error)
      } catch {
        // Swallow errors thrown by the hook itself.
      }
      return true
    }

    const now = Date.now()
    if (now - lastReportedAt < REPORT_INTERVAL_MS) {
      return false
    }
    lastReportedAt = now
    console.error(`[logixlysia] ${name} transport failed:`, error)
    return true
  }
}
```

`transportError(adapter, detail)` (`:192-196`) builds `new Error('[logixlysia] <adapter> transport: <detail>')`.

**JSON**: `stringifyForLog` (`src/utils/json.ts:203`) is the serializer the adapter uses. For an array of plain objects, `'[' + parts.join(',') + ']'` where each part is `stringifyForLog(event)` gives the same text as `stringifyForLog(events)`.

**Tests to model after**, `__tests__/adapters/datadog.test.ts`: `CLEAR_ENV` (`:5-13`), `eventsWithMeta(...metas)` (`:36-52`) creates `createDatadogTransport({ apiKey: 'dd-key' })`, logs, flushes, and parses `stub.calls[0]?.body`. `stubFetch` and `stubEnv` come from `__tests__/adapters/helpers.ts`.

**The docs page**, `apps/docs/content/adapters/datadog.mdx`: `## Payload` (`:72-80`) lists what each event carries; `## Troubleshooting` (`:86`) lists failure messages.

Repo conventions that apply here:

- CI pins Bun 1.3.14 (root `package.json` `packageManager`). The package promises Node `>=22`.
- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. A callback parameter named `error` trips `promise(prefer-await-to-callbacks)`; name it `thrown` or `failure`.
- Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`. Do not name it anywhere else: code, comments, tests, commits, the changeset, docs, PR text.

## Design

- `MAX_LOG_BYTES = 1_000_000`. Datadog writes "1MB"; the decimal value is the smaller reading and so the safe one.
- Each entry is encoded once per transport, cached in a `WeakMap<LogEntry, string>`, so a 413 split or a retry does not re-trim or re-report it. `body` becomes `entries => \`[${entries.map(encode).join(',')}]\``.
- Fast path: when `text.length * 3 <= MAX_LOG_BYTES` the event cannot be over the limit (one UTF-16 unit is at most 3 UTF-8 bytes), so nothing is measured. Otherwise measure with `new TextEncoder().encode(text).length`.
- Over the limit, the candidates for removal are the event's own fields except `ddsource`, `ddtags`, `hostname`, `http`, `message`, `service`, `span_id`, `status`, `timestamp` and `trace_id`. A candidate whose value is a plain object (`isPlainObject` from `./adapters/shared`) is replaced by its children, one level down, named with a dot: `context.blob`, `error.stack`. So `context.requestId` survives when only `context.blob` is large. Candidates are sorted by the byte size of their serialized value, largest first, and removed one at a time until the event, with `logixlysiaTrimmedFields: [<removed paths, in removal order>]` added, fits. Remove a child with `delete (event[parent] as Record<string, unknown>)[child]` on a shallow copy of that parent, never on `entry.meta`.
- If the event is still over the limit after every candidate is gone, the `message` is cut: keep the first part and append `…[truncated]`, re-measure, and repeat with a shorter cut until it fits (2 or 3 rounds; cut by `Math.floor(message.length * MAX_LOG_BYTES / size) - 64` characters, and drop a trailing lone high surrogate). `message` is then also named in `logixlysiaTrimmedFields`.
- If it still does not fit (only an absurd `service` or tag set could do that), send it as it is; Datadog truncates it. The report below still fires.
- Each trimmed record is reported once: `report(transportError('Datadog', \`a ${size}-byte log was over Datadog's 1 MB limit, so ${count} field(s) were left out; the log names them in logixlysiaTrimmedFields\`))`, with `report = createQueueReporter('Datadog', options.onError)`. The message carries no field names and no values, because stderr and error trackers should not receive the record's keys or data.
- `onDropped` is not called: every record is delivered.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Focused tests | `cd packages/logixlysia && bun test __tests__/adapters/datadog.test.ts` | all pass |
| Adapter suites | `cd packages/logixlysia && bun test __tests__/adapters` | 0 fail |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` (repo root) | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/datadog.ts`
- `packages/logixlysia/src/adapters/shared.ts` (only: add `export` to `createQueueReporter`)
- `packages/logixlysia/__tests__/adapters/datadog.test.ts`
- `apps/docs/content/adapters/datadog.mdx` (sections `## Payload` and `## Troubleshooting`)
- `.changeset/datadog-records-fit-the-size-limit.md` (create)

**Out of scope** (do NOT touch):

- The 5 MB per-request limit and the 1000-entry limit: a request over 5 MB is already answered 413 and split by `postSplittingOn413`.
- Any other adapter (Axiom, Sentry, and the rest have their own limits; each is its own plan).
- `createHttpTransport`, `postWithRetry`, the queue, `onDropped` semantics.
- `logixlysia/http` exports (`src/http.ts`): `createQueueReporter` stays internal.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p20b-315-datadog-size-limit` from `origin/main`.
- Atomic Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `feat(adapters): send buffered entries before a script exits`.
- NO attribution of any kind: no `Co-Authored-By`, no "Generated with", no mention of AI, agents, plans or plan numbers, in commits or PR text.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config. The failing tests go in the same commit as the change.
- Do not push and do not open a pull request unless your dispatcher tells you to. If you open one, open it ready for review with a `type(scope): subject` title.

## Steps

### Step 1: Write the failing tests

Add a `describe('size limit', ...)` block to `__tests__/adapters/datadog.test.ts`, using `stubEnv(CLEAR_ENV)` and `stubFetch()` as `eventsWithMeta` does, with `createDatadogTransport({ apiKey: 'dd-key', onError: e => errors.push(e as Error), onDropped: d => dropped.push(d) })`:

1. `a record over 1 MB loses its largest field and names it` — log `('INFO', 'big', { context: { blob: 'x'.repeat(2_000_000), requestId: 'r1' }, request: { method: 'GET', url: 'http://localhost/a' } })`. Expect: one request; the event's JSON (`JSON.stringify(event)`) is at most 1,000,000 bytes (`new TextEncoder().encode(...).length`); `event.context` equals `{ requestId: 'r1' }`; `event.logixlysiaTrimmedFields` equals `['context.blob']`; `event.request` is intact; `errors` has one entry whose message contains `1 MB` and does not contain `blob`; `dropped` is empty.
2. `fields go largest first and stop once the record fits` — meta `{ a: 'x'.repeat(700_000), b: 'y'.repeat(600_000), c: 'z'.repeat(10) }`. Expect `logixlysiaTrimmedFields` `['a']`, `b` and `c` kept.
3. `a message over 1 MB is cut and marked` — `log('INFO', 'm'.repeat(1_100_000), {})`. Expect the event fits, `event.message` ends with `…[truncated]`, `logixlysiaTrimmedFields` contains `'message'`, one `errors` entry, `dropped` empty.
4. `multi-byte text is measured in bytes` — meta `{ note: 'é'.repeat(600_000) }` (1.2 MB in UTF-8, 600,000 UTF-16 units). Expect `logixlysiaTrimmedFields` `['note']`.
5. `a record under the limit is sent as it is` — the existing shape: meta `{ context: { requestId: 'r1' } }`; expect no `logixlysiaTrimmedFields` key and no `errors` entry.
6. `a trimmed record is reported once when a 413 splits its batch` — `stubFetch([{ status: 413 }, { status: 202 }, { status: 202 }])`, `maxBatchSize: 2`, log the record of test 1 and one small record, flush. Expect `errors` to have exactly one entry about the size limit (filter by message containing `1 MB`), and the trimmed event in the second or third call's body.
7. `the other records of the batch are untouched` — log the big record of test 1 and `('INFO', 'small', { a: 1 })`; expect the second event deep-equals what `eventWithMeta({ a: 1 })` sends today for message `small` (no extra key).

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/datadog.test.ts` → tests 1, 2, 3, 4 and 6 fail on today's source (no `logixlysiaTrimmedFields`, no error); 5 and 7 pass; every other test passes. Record the failing names for the PR.

### Step 2: Export the reporter

In `src/adapters/shared.ts:704`, change `const createQueueReporter` to `export const createQueueReporter`. Nothing else in that file.

**Verify**: `bun run typecheck` → exit 0.

### Step 3: Trim in the Datadog adapter

In `src/datadog.ts`:

1. Import `createQueueReporter` and `isPlainObject` from `./adapters/shared`.
2. Add module constants next to `DEFAULT_SITE`:

   ```ts
   /** Datadog accepts a larger log with a 2xx, then truncates or drops it. */
   const MAX_LOG_BYTES = 1_000_000
   const TRIMMED_FIELDS_KEY = 'logixlysiaTrimmedFields'
   const TRUNCATED_MARK = '…[truncated]'
   /** Fields Datadog reads to place the log; they are never removed. */
   const KEPT_FIELDS = new Set([
     'ddsource',
     'ddtags',
     'hostname',
     'http',
     'message',
     'service',
     'span_id',
     'status',
     'timestamp',
     'trace_id'
   ])
   const encoder = new TextEncoder()
   const byteLength = (text: string): number =>
     text.length * 3 <= MAX_LOG_BYTES
       ? text.length
       : encoder.encode(text).length
   ```

   `byteLength` may return the UTF-16 length on the fast path; that is fine because it is only ever compared with `MAX_LOG_BYTES`, and on that path the true size is below the limit. Use the real `encoder.encode(text).length` when you put the size in the error message.

3. Inside `createDatadogTransport`, after `toEvent`, add `const report = createQueueReporter('Datadog', options.onError)`, a `fitToLimit(event): { text: string; size: number; trimmed: number }` that implements the Design section, and:

   ```ts
   const encoded = new WeakMap<LogEntry, string>()
   const encode = (entry: LogEntry): string => {
     const cached = encoded.get(entry)
     if (cached !== undefined) {
       return cached
     }
     const { size, text, trimmed } = fitToLimit(toEvent(entry))
     if (trimmed > 0) {
       report(
         transportError(
           'Datadog',
           `a ${size}-byte log was over Datadog's 1 MB limit, so ${trimmed} field(s) were left out; the log names them in ${TRIMMED_FIELDS_KEY}`
         )
       )
     }
     encoded.set(entry, text)
     return text
   }
   ```

4. Change `body` to `entries => \`[${entries.map(encode).join(',')}]\``.

Keep `fitToLimit` a plain function of the event; it must not read or write `entry.meta`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/datadog.test.ts` → 0 fail, the new tests included. `cd packages/logixlysia && bun test __tests__/adapters` → 0 fail. `bun run typecheck` → exit 0. `bun run lint` → exit 0 (after the changeset in Step 4 exists; run `bun run format` first).

Commit: `feat(datadog): keep each log under Datadog's 1 MB limit`. Body: Datadog answers 2xx and then truncates or drops a larger log, so nothing reported the loss; the adapter now removes the largest fields first, names them in `logixlysiaTrimmedFields`, cuts the message only as a last resort, and reports each trim once through `onError`. Include the changeset from Step 4 in this commit if `bun run lint` asks for it.

### Step 4: Docs and changeset

- `apps/docs/content/adapters/datadog.mdx`, `## Payload` list (line 76-80): add a bullet: "**Size limit** — Datadog accepts a log over 1 MB with a 2xx response and then truncates or drops it. A log whose JSON is over 1,000,000 bytes is trimmed before it is sent: the largest fields go first, one level down so `context.requestId` stays when only another context field is large, and their names are listed in `logixlysiaTrimmedFields`. The message is cut, ending in `…[truncated]`, only when that is not enough. Each trimmed log is reported once through `onError`."
- Same file, `## Troubleshooting`: add "**`log was over Datadog's 1 MB limit`** — a record was trimmed to fit; search `@logixlysiaTrimmedFields:*` in Datadog to find them, and log the large value elsewhere (a file, or an id that points to it)."
- Create `.changeset/datadog-records-fit-the-size-limit.md`:

  ```md
  ---
  'logixlysia': minor
  ---

  The Datadog adapter keeps each log under Datadog's 1 MB limit. Datadog accepts a larger log with a 2xx response and then truncates or drops it, so the loss was never reported. A log over the limit now loses its largest fields first, names them in `logixlysiaTrimmedFields`, has its message cut only when that is not enough, and is reported once through `onError`.
  ```

**Verify**: `bun run lint` → exit 0. `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main -- . ':!apps/docs/content/comparison.mdx' ':!apps/docs/content/migration-from-*.mdx' | grep -i "$NAME"` → prints nothing.

Commit (if not already in the first commit): `docs(datadog): say what happens to a log over 1 MB`.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Seven tests in `__tests__/adapters/datadog.test.ts` (Step 1). Tests 1-4 and 6 fail on `612274d5`'s `src/datadog.ts` and pass after Step 3: prove it by running the focused file before Step 3 and pasting the failing names into the PR or report.
- Test 6 pins the once-only report across a 413 split; test 7 pins that small records are unchanged.
- Existing Datadog tests keep passing; they all send small records.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "MAX_LOG_BYTES = 1_000_000" packages/logixlysia/src/datadog.ts` prints one line
- [ ] `grep -n "export const createQueueReporter" packages/logixlysia/src/adapters/shared.ts` prints one line
- [ ] `cd packages/logixlysia && bun test __tests__/adapters/datadog.test.ts` reports 0 fail, including the seven new tests
- [ ] `.changeset/datadog-records-fit-the-size-limit.md` exists with `'logixlysia': minor`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- An existing Datadog test fails after Step 3: the shape of small events changed, which this plan must not do.
- The change seems to need edits to the queue, `postWithRetry`, or `onDropped`.
- A test needs more than 5 s: trimming is measuring too much (check the fast path).

## Maintenance notes

- Datadog's limit and its 2xx behaviour come from the vendor page cited above, not from a live account. If Datadog starts answering 413 or 400 for a single large log, the trim still keeps such logs out of that path.
- Trimming goes one level down. A record whose bulk sits deeper (`context.order.items`) loses the whole `context.order`. Going deeper is possible but each level costs another serialization of the candidates.
- The cache is a `WeakMap` keyed by the entry, so a record is trimmed and reported once even when a 413 split encodes it twice; it is collected with the entry.
- A reviewer should check that `entry.meta` is never mutated (the same entry can be encoded again after a split), and that the error message carries no field name or value.
- Deferred: the same check for other adapters with a per-record limit (Sentry 1 MiB per item, Axiom, Better Stack). Each needs its vendor's documented behaviour first.
