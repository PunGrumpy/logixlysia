# Plan 208: A record replayed by tail sampling or delayed by redaction keeps the time it was logged

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/sampling/index.ts packages/logixlysia/src/logger packages/logixlysia/src/output packages/logixlysia/src/adapters/shared.ts packages/logixlysia/src/desertant.ts packages/logixlysia/src/types/config.ts packages/logixlysia/src/interfaces.ts packages/logixlysia/src/testing.ts` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: plans/196-with-redaction-reports-failures-without-on-error.md, plans/197-failed-send-does-not-print-the-endpoint-url.md (both edit files this plan edits; they must be merged first)
- **Category**: bug
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

Tail sampling holds a request's quiet lines in memory and writes them only when the request turns out to be worth keeping: it failed, or it was slow. Those are the requests whose timeline matters most. Today every replayed line is stamped with the moment of replay, the end of the request, on the console, in the log file and in every adapter. A probe on `bada614` logged `step1` at `…57.187Z` and `step2` at `…57.587Z` inside a failing request; all three records reached the transport stamped `…57.590Z`. A backend that sorts by timestamp shows the trail collapsed onto one instant. `withRedaction` has the same defect by another route: it calls the wrapped transport after the model has answered, so a record is stamped when redaction finished, 100 ms to a second late in an earlier probe.

Both come from one gap: a record has no time of its own, and each sink asks the clock when it writes. This plan gives a record its time and carries it to every sink.

## Current state

**Where a record is held.** `packages/logixlysia/src/sampling/index.ts:25-31`:

```ts
/** A head-dropped record held until its request's tail verdict is known. */
export interface BufferedRecord {
  data: Record<string, unknown>
  /** Elapsed time at capture, so a replayed record keeps its original duration. */
  durationMs: number
  level: LogLevel
}
```

It is filled in `packages/logixlysia/src/logger/emit.ts:250-256`:

```ts
if (decision === 'buffer') {
  sampling.buffer(request, {
    data,
    durationMs: input.durationOverride ?? elapsedMs(store.beforeTime),
    level
  })
  return 'buffered'
}
```

and replayed in `packages/logixlysia/src/logger/index.ts:275-292`:

```ts
const replayed = sampling.finalize(request, outcome)
for (const record of replayed) {
  emit({
    bypassSampling: true,
    contextStore,
    data: record.data,
    durationOverride: record.durationMs,
    formatContext,
    level: record.level,
    options,
    request,
    sampling,
    sinks,
    // Unread on this path: `durationOverride` supplies the duration each
    // record had when it was captured.
    store: ZERO_STORE
  })
}
```

`durationOverride` is the exemplar: one optional field on `EmitInput` that travels from the buffer to the line builders. The time travels the same way.

**Where the clock is read today.**

- `packages/logixlysia/src/output/json-line.ts:41`: `['timestamp', new Date().toISOString()],` (JSON console lines and JSON file lines).
- `packages/logixlysia/src/output/file.ts:60`: the text file line starts with `${new Date().toISOString()}`.
- `packages/logixlysia/src/logger/create-logger.ts`: the text console line's `{now}` and `{epoch}` tokens, built in `getTimestampTokens` (around line 718) and used around line 888.
- `packages/logixlysia/src/adapters/shared.ts:1078-1084`, every HTTP adapter:

```ts
    log: (level, message, meta) =>
      queue.push({
        level,
        message,
        meta: snapshotMeta(meta ?? {}),
        timestamp: new Date()
      }),
```

**How transports are called.** `packages/logixlysia/src/output/index.ts:120-135`:

```ts
  const message = typeof data.message === 'string' ? data.message : ''
  const meta = toRecordMeta(input)

  for (const transport of transports) {
    if (isBelowMinLevel(level, transport.minLevel)) {
      continue
    }
    try {
      const result = transport.log(level, message, meta)
```

The public `Transport` interface is defined in `packages/logixlysia/src/types/config.ts` (`grep -n "interface Transport" -A 30 packages/logixlysia/src/types/config.ts`); its `log` takes `(level, message, meta?)`. `packages/logixlysia/src/interfaces.ts` only re-exports it, and `packages/logixlysia/src/index.ts` re-exports it again in its `export type { ... }` list (search `Transport` there).

**The redaction wrapper.** `packages/logixlysia/src/desertant.ts`: `log(level, message, meta)` at line 488 queues a task; the task awaits the model and then calls `deliver(level, message, meta)` (lines 442-455), which calls `transport.log(level, message, meta)`.

**The design this plan uses, and the one it rejects.** The time is passed to transports as an optional fourth argument, `details`, an object with one field `time: Date`. It is not put into `meta`: adapters spread `meta` into the event they send (`...entry.meta` in `datadog.ts`), so a new `meta` key would appear as a new attribute in every backend and could collide with a user's own field. A fourth argument is invisible to an existing transport that declares three parameters.

Tests to model on: `packages/logixlysia/__tests__/sampling/plugin.test.ts` (tail rescue through the plugin with a capturing transport), `packages/logixlysia/__tests__/adapters/desertant.test.ts`, `packages/logixlysia/__tests__/adapters/shared.test.ts`, `packages/logixlysia/__tests__/output/file-format-json.test.ts`, `packages/logixlysia/__tests__/plugin/json-console.test.ts`. `packages/logixlysia/__tests__/api` holds a snapshot of the public API surface; it will need its snapshot updated for the new type.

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

- `packages/logixlysia/src/types/config.ts` (the `Transport.log` signature and a new exported `LogDetails` type)
- `packages/logixlysia/src/interfaces.ts` (only to re-export `LogDetails` beside `Transport`)
- `packages/logixlysia/src/sampling/index.ts` (`BufferedRecord`)
- `packages/logixlysia/src/logger/emit.ts`, `packages/logixlysia/src/logger/index.ts`, `packages/logixlysia/src/logger/create-logger.ts`
- `packages/logixlysia/src/output/index.ts`, `packages/logixlysia/src/output/json-line.ts`, `packages/logixlysia/src/output/file.ts`
- `packages/logixlysia/src/adapters/shared.ts` (the `log` at the end of `createAdapterTransport` only)
- `packages/logixlysia/src/desertant.ts` (`log` and `deliver` only)
- `packages/logixlysia/src/testing.ts` (only if its transport should expose the time; see Step 5)
- `packages/logixlysia/src/index.ts` (only to re-export `LogDetails` beside `Transport`)
- Tests under `packages/logixlysia/__tests__` for the above, and the API snapshot under `packages/logixlysia/__tests__/api`
- `apps/docs/content/features/transports.mdx`, `apps/docs/content/features/sampling.mdx`, `apps/docs/content/integrations/desertant.mdx`, `apps/docs/content/api-reference.mdx`
- `.changeset/record-keeps-logged-time.md` (create)

**Out of scope** (do NOT touch):

- Any adapter file other than `adapters/shared.ts`. Each adapter already formats `entry.timestamp`; they need no change.
- `store.pino` lines. pino stamps its own lines.
- The queue, retry and batch code in `adapters/shared.ts`.
- The order in which replayed records are written.

## Git workflow

- You are already on branch `fix/record-keeps-logged-time` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/record-keeps-logged-time.md` with exactly this shape, the bump being `minor`:

  ```md
  ---
  'logixlysia': minor
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing tests

1. **Tail replay, transports.** In `__tests__/sampling/plugin.test.ts` (or a new file beside it): `sampling: { head: { INFO: 0 }, tail: { status: 500 } }`, a capturing transport that records the fourth argument, and a route that logs `step one`, waits about 40 ms (use the helper in `__tests__/_helpers/sleep.ts`), then throws. Assert the transport received `step one` with `details.time` a `Date` at least 30 ms earlier than the `details.time` of the request's `ERROR` line.
2. **Tail replay, JSON line.** Same request with `consoleFormat: 'json'` and the console captured: the `timestamp` of the `step one` line is at least 30 ms earlier than the timestamp of the error line.
3. **Adapters.** In `__tests__/adapters/shared.test.ts`: a transport from `createHttpTransport` whose `body` function records `entries[0].timestamp`; call `transport.log('INFO', 'x', {}, { time: new Date('2020-01-02T03:04:05.000Z') })` and flush. Assert the entry's `timestamp` is that date. Without the fourth argument the timestamp is within a second of now (unchanged).
4. **Redaction wrapper.** In `__tests__/adapters/desertant.test.ts`: a stub redactor that takes about 40 ms and an inner transport recording the fourth argument. Log one record with no `details`: the inner transport receives `details.time` at least 30 ms earlier than the moment it was called. Log one with `details.time` set to a fixed date: the inner transport receives that date.
5. **Live records.** One assertion in an existing transport test: a record that is not buffered still reaches a transport with a `details.time` that is a `Date`.

**Verify**: run the touched test files → the new tests fail (no fourth argument, or the timestamps are equal).

### Step 2: Give a record its time

- `types/config.ts`: export `interface LogDetails { time: Date }` with a one-line doc comment saying it is when the record was logged, which for a record replayed by tail sampling or delayed by redaction is earlier than when the transport is called. Add `details?: LogDetails` as the fourth parameter of `Transport.log`. Re-export `LogDetails` from `interfaces.ts` and from `index.ts`, beside `Transport` in each.
- `sampling/index.ts`: add `loggedAt: number` (epoch milliseconds, from `Date.now()`; a number so a head-dropped record that is never rescued costs no allocation) to `BufferedRecord`, documented like `durationMs`.
- `emit.ts`: add an optional `loggedAt?: number` to `EmitInput`. When buffering, store `input.loggedAt ?? Date.now()`. When writing, resolve the time once per record (`new Date(input.loggedAt ?? Date.now())`) and pass that one `Date` to `logToTransports`, `logToFile`, `formatJsonLine` and `formatTextLine`.
- `logger/index.ts`: the replay loop passes `loggedAt: record.loggedAt`.
- `output/index.ts`: `logToTransports` calls `transport.log(level, message, meta, { time })`.
- `output/json-line.ts`, `output/file.ts`, `create-logger.ts`: use the passed time where they read the clock today. Each keeps reading the clock when no time is passed, so callers outside this path are unchanged.

**Verify**: `cd packages/logixlysia && bun test __tests__/sampling __tests__/output __tests__/plugin/json-console.test.ts` → tests 1, 2 and 5 pass.

### Step 3: Adapters and the redaction wrapper

- `adapters/shared.ts`: `log: (level, message, meta, details) => queue.push({ ..., timestamp: details?.time ?? new Date() })`.
- `desertant.ts`: `log` takes the fourth parameter, fixes `const time = details?.time ?? new Date()` before queueing, and `deliver` passes `{ time }` to the wrapped transport, on the redacted path and on the `onFailure: 'forward'` path.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters` → all pass.

### Step 4: Public surface and docs

- Update the API snapshot the way the test in `__tests__/api` says to (read its failure message; do not hand-edit a generated file if the test regenerates it).
- `features/transports.mdx`: in the custom transport section, show the fourth parameter and say what `time` is.
- `features/sampling.mdx`, "What It Costs": a replayed record keeps the duration and the time it had when it was captured.
- `integrations/desertant.mdx`: the wrapped transport receives each record with the time it was logged, not the time redaction finished.
- `api-reference.mdx`: add `LogDetails` where `Transport` is described.

**Verify**: `grep -n "LogDetails\|details" apps/docs/content/features/transports.mdx` → at least one match.

### Step 5: The testing transport

Read `packages/logixlysia/src/testing.ts`. If its recorded entries have an obvious place for a `time: Date` field (they record level, message and meta per line), add it and one test. If adding it would change an existing snapshot or equality assertion in user code (`toEqual` on a whole record), leave it out and say so in your report.

### Step 6: Changeset and full check

The changeset (minor) says: a line replayed by tail sampling, and a record sent through `withRedaction`, now carry the time they were logged on the console, in the file and in every adapter; custom transports receive it as an optional fourth argument `{ time }`.

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- The five tests of Step 1, plus any for Step 5.
- Timing assertions use a 40 ms wait and a 30 ms threshold, so a slow machine cannot fail them by being slow; never assert an upper bound on elapsed time.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The five tests pass and failed before Steps 2 and 3
- [ ] `grep -n "new Date()" packages/logixlysia/src/output/json-line.ts packages/logixlysia/src/output/file.ts` → each remaining match is a fallback (`?? new Date()` or equivalent)
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- The files this plan depends on (`desertant.ts`, `adapters/shared.ts`) differ from the excerpts in a way that is not explained by plans 196 and 197 having merged (a stderr fallback in `report`, a new error in the `fetch` catch).
- A line builder is called from a path where no record time exists and no sensible fallback can be chosen.
- The API snapshot test shows a change other than the new `LogDetails` type and the fourth `log` parameter.
- The diff exceeds about 400 changed lines excluding tests and docs.

## Maintenance notes

- Buffered records now hold one more number each. The docs promise a head-dropped record "pays close to nothing"; `Date.now()` keeps that true. Do not store a `Date` in the buffer.
- A transport written by a user against the three-parameter signature keeps working and stamps its own time, as before.
- Adapter `timestamp` now means "when the record was logged", and the doc comment on `LogEntry.timestamp` in `adapters/shared.ts` ("When the transport received the record") is in a file whose other lines are out of scope: update that one comment line.
