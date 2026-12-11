# Plan 263: A line tail sampling rescues shows the context and data it was logged with

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/logger/emit.ts packages/logixlysia/src/logger/index.ts packages/logixlysia/src/context/request-context.ts packages/logixlysia/src/sampling/index.ts apps/docs/content/features/sampling.mdx` If any of these changed, compare the excerpts below with the live code; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

Tail sampling exists to debug failed requests: lines head sampling dropped are held and replayed when the request ends badly. Today a held line is stored as the raw `data` of the log call and merged with the request's context only at replay, and any object passed to the call is held by reference. So a rescued line shows the request's final context and the caller's later edits, not what was true when it was logged. A probe (handler merges `{ step: 'validate' }`, logs `debug('validating', ctx)` with `ctx = { attempt: 1 }`, then sets `ctx.attempt = 2`, merges `{ step: 'charge', cardLast4: '4242' }` and throws) prints the same `debug` line as `{"step":"validate","attempt":1}` unsampled and `{"step":"charge","cardLast4":"4242","attempt":2}` when sampled and rescued. A trail that shows a step the request had not reached yet misleads the person debugging it.

After this plan a rescued line prints what it would have printed unbuffered.

## Current state

Paths below `src/` and `__tests__/` are relative to `packages/logixlysia/`.

- `src/logger/emit.ts` — `emit` decides sampling and either buffers or calls `writeRecord`.
  - Buffer path, lines 263-276: `sampling.buffer(request, { data, durationMs, level, loggedAt })` stores the caller's `data` object as is.
  - `writeRecord`, lines 170-173, merges context at write time: `mergeLogDataContext(data, contextStore.peekContext(request))`, then redacts and formats inside `emit`'s `try` (`reportFormatError` on throw, lines 279-283).
  - `EmitInput.bypassSampling` (line 126) is set only by the replay loop.
- `src/logger/index.ts:275-293` — `finalizeRequest` replays each `BufferedRecord` through `emit({ bypassSampling: true, data: record.data, ... })`, so `writeRecord` merges the _final_ context into it.
- `src/sampling/index.ts:26-33` — `BufferedRecord { data, durationMs, level, loggedAt }`. The buffer is capped per request by `maxBufferedPerRequest` (default 100).
- `src/context/request-context.ts:155-180` — `mergeLogDataContext(data, accumulated)` returns `{ ...data, context: merged }`, with nested plain objects merged into fresh objects by `mergeValue` (it never mutates its inputs). The same file has `isPlainObject` and `defineField` (defineProperty, so an own `__proto__` key stays a key).
- Existing copy helper: `snapshotMeta` in `src/adapters/shared.ts:148` round-trips each value through `stringifyForLog` and `JSON.parse`. It turns an `Error` into a plain object without a stack, a `Date` into a string, and drops functions. The text formatter (`src/logger/create-logger.ts:446`, `590-598`) renders `Error` values and their stack location specially, so `snapshotMeta` would make a rescued line print differently from an unbuffered one. Do not reuse it here.
- Response-phase enrichers merge fields into the context before `finalizeRequest` runs (`src/index.ts:735-745`). Today a rescued mid-handler line picks those up; after this plan it does not, which is what the same line shows unsampled.
- `apps/docs/content/features/sampling.mdx:112` ("What It Costs") says a held record "skips context merging" and keeps "only its raw `data`".

## Commands you will need

| Purpose | Command (from the worktree root) | Expected |
| --- | --- | --- |
| Install | `bun install` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/sampling/replayed-context.test.ts` | all pass |
| Everything | `bun run check` | exit 0 (lint, changeset check, typecheck, build, tests) |

## Scope

**In scope**: `src/context/request-context.ts`, `src/logger/emit.ts`, `src/logger/index.ts`, `src/sampling/index.ts` (doc comment only), `__tests__/sampling/replayed-context.test.ts` (create), `__tests__/logger/emit-buffer-duration.test.ts` (its `contextStore: {} as never` stub must become `createRequestContextStore()`, since buffering now reads the store), `apps/docs/content/features/sampling.mdx`, `.changeset/rescued-lines-keep-the-context-they-were-logged-with.md` (create).

**Out of scope**: what a transport receives for an unbuffered line (still the live objects; built-in adapters snapshot on their own); the `keep` predicate's `context` argument; `snapshotMeta`; any public type.

## Steps

### Step 1: Capture the record when it is buffered

In `src/context/request-context.ts` add, after `mergeLogDataContext`:

- `copyPlain(value, copies: Map<object, unknown>, depth)`: returns primitives, non-plain objects (Error, Date, Map, class instances, functions) and anything past depth 64 as they are; copies arrays and plain objects (null-prototype ones stay null-prototype, fields set with `defineField`); records each copy in `copies` first so shared and circular references stay shared in the copy.
- `export const captureLogData = (data, accumulated) => copyPlain(mergeLogDataContext(data, accumulated), new Map(), 0)`.

In `src/logger/emit.ts`, buffer path: compute `captureLogData(data, contextStore.peekContext(request))` inside a `try`; on throw (a getter in the data) call `reportFormatError(error, config?.onError)` and return `'dropped'`, as the write path does for a record it cannot build. Buffer the captured data.

**Verify**: `bun run --cwd packages/logixlysia typecheck` → exit 0.

### Step 2: Replay without merging again

Rename `EmitInput.bypassSampling` to `replayed`, with a doc comment saying sampling has ruled and the data already carries the context it was logged with. In `writeRecord`, `const dataWithContext = replayed ? data : mergeLogDataContext(...)`. In `emit`, `if (sampling && !replayed)`. In `src/logger/index.ts` `finalizeRequest`, pass `replayed: true`. Update the `BufferedRecord.data` doc comment in `src/sampling/index.ts`.

**Verify**: `grep -rn bypassSampling packages/logixlysia/src` → no matches; the probe scenario prints `{"step":"validate","attempt":1}` for the rescued `debug` line.

### Step 3: Tests

Create `__tests__/sampling/replayed-context.test.ts` (model the app and capture transport on `__tests__/sampling/plugin.test.ts`; the transport must `structuredClone` its `meta` on arrival, since an unbuffered line hands it live objects). Sampling `{ head: { DEBUG: 0, INFO: 0 }, tail: { status: 500 } }`. Cases:

1. The probe scenario, with the passed object holding a nested array that is also mutated: the rescued `debug` line's `context` equals the unsampled one, `{ attempt: { count: 1, tags: ['first'] }, step: 'validate' }`. Fails on `1f3f0d3`.
2. The same on a JSON console line (`consoleFormat: 'json'`, `disableInternalLogger: false`, spy `console.debug`). Fails on `1f3f0d3`.
3. The failure line still carries the final context (`cardLast4`, `step: 'charge'`).
4. An `Error` in the context stays an `Error`, and a circular object stays circular (`node.self === node`).

**Verify**: the file passes; with `src` stashed, cases 1 and 2 fail.

### Step 4: Docs and changeset

Rewrite the "What It Costs" paragraph in `sampling.mdx`: a held record keeps its data merged with the context as they were when logged; plain objects and arrays are copied, other values kept as they are; an unrescued request pays only that copy. Add a `patch` changeset in plain words.

**Verify**: `bun run check` → exit 0.

## Done criteria

- [ ] `bun run check` exits 0.
- [ ] Cases 1 and 2 of the new test fail on `1f3f0d3` and pass on the branch.
- [ ] `grep -rn bypassSampling packages/logixlysia/src` returns nothing.
- [ ] No public type or export changed (`__tests__/api` snapshots untouched).

## STOP conditions

- Replayed records no longer reach `writeRecord` through `emit`, or the buffer stores something other than `data` (the drift check will show it).
- A test outside the new file fails because a rescued line lost a context field it relied on, other than response-enricher fields (those are expected to go; report any other).

## Maintenance notes

- Held records now cost one merge and one plain copy each, bounded by `maxBufferedPerRequest`. A request that is never rescued pays that instead of nothing.
- Class instances, `Date`, `Map` and `Error` values are held by reference, so a caller mutating one after the call still shows the later state. Copying them would change their type and what the formatter prints.
- A reviewer should check that nothing else sets `replayed`, since it skips both sampling and the context merge.
