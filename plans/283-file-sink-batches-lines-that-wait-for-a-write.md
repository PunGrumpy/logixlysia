# Plan 283: Lines that wait for a file write go out together in the next write

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/output/file-sink.ts packages/logixlysia/__tests__/output/` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: MED
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

With file logging on (the default), every request appends a line to the log file through one `FileSink` per path. The sink batches only the lines logged in the same microtask turn. Requests arrive one per macrotask, so on a busy server almost every line becomes its own batch and its own `write` call, queued behind the one before. When the disk is slow, the queue of pending writes grows as long as requests keep coming, one promise and one queued write per line.

Measured at `1f3f0d3` (Bun 1.4.5, a probe that writes one 151-byte line per macrotask and counts `FileHandle.write` calls):

| Case | Write calls today | Time today | Write calls after this plan | Time after |
| --- | --- | --- | --- | --- |
| 2,000 lines, normal disk | 2,000 | 83 ms | 146 | 31 ms |
| 500 lines, each write slowed by 5 ms | 500 | 2,716 ms | 2 to 3 | 13 to 39 ms |

After this plan, a batch stays open until its write actually starts, so every line that arrives while the previous write is in flight joins one write. Each line's promise still resolves only after its own bytes are in the file, and the order of lines in the file is unchanged.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/output/file-sink.ts` — the per-path sink: `write` (lines 67-93) batches lines, `flushAfter` (95-101) chains a batch behind the previous one, `flushBatch` (103-125) opens, rotates and writes, `flush` (244-251) and `close` (253-270) wait on the chain.

**Where a batch closes today.** `src/output/file-sink.ts:67-101`:

```ts
  write(line: string, options: FileSinkOptions): Promise<void> {
    // Always use the latest call's options, in case config differs between
    // calls to the same path (e.g. in tests).
    this.latestOptions = options

    const { promise, reject, resolve }: PromiseWithResolvers<void> =
      Promise.withResolvers()

    if (this.pendingBatch) {
      this.pendingBatch.lines.push(line)
      this.pendingBatch.resolvers.push({ reject, resolve })
      return promise
    }

    const batch: PendingBatch = {
      lines: [line],
      resolvers: [{ reject, resolve }]
    }
    this.pendingBatch = batch

    queueMicrotask(() => {
      this.pendingBatch = null
      this.flushChain = this.flushAfter(this.flushChain, batch)
    })

    return promise
  }

  private async flushAfter(
    prior: Promise<void>,
    batch: PendingBatch
  ): Promise<void> {
    await settle(prior)
    await this.flushBatch(batch)
  }
```

The microtask sets `pendingBatch = null` one microtask after the first line, long before the previous batch's write finishes. A line that arrives in the next macrotask finds no pending batch, starts its own, and is chained behind the one before. `flushBatch` reads `batch.lines` only when it starts (`const text = batch.lines.join('')`, line 105), so a batch can safely keep growing until then.

**`flush` and `close` yield once because of that microtask.** `src/output/file-sink.ts:244-263`:

```ts
  async flush(): Promise<void> {
    // write() chains onto flushChain from a microtask, so yield once before
    // reading the chain or a write issued in the same tick would be missed.
    await Promise.resolve()
    await this.flushChain
    // Read after the chain: a batch it just wrote may have queued an archive.
    await archivesSettled(this.filePath)
  }

  async close(): Promise<void> {
    // Same yield as flush(): a batch still pending when close() was called,
    // including lines that join it later in this tick, is chained ahead of
    // the close. A write that starts a new batch after this call goes behind.
    await Promise.resolve()
    const closed = this.closeAfter(this.flushChain)
    ...
    const idle = this.flushChain === step && this.pendingBatch === null
```

Once `write` chains the batch synchronously, both yields have nothing left to wait for. A prototype that chained synchronously and removed both yields kept every documented guarantee: a batch pending when `close()` is called, and lines that join it later, are written before the close; a line that starts a new batch after `close()` goes behind it and reopens the file.

**Prototype at `1f3f0d3`.** The change in Steps 2 and 3, applied to a copy of the package: the new tests pass, and `bun test __tests__/output __tests__/plugin` gave `531 pass, 0 fail`; the full suite gave `2298 pass` with one failure in `__tests__/api/surface.test.ts` that came from the copy lacking `bunup.config.ts`, not from the change. Rotation (`maybeRotate`), archiving (`queueArchive`, `archivesSettled`) and short-write handling (`writeAll`) were not touched.

**Test pattern to copy.** `__tests__/output/file-sink-short-write.test.ts` patches `FileHandle.prototype.write` through a handle it opens and closes itself, runs the test, and restores the real `write` in `finally`; it uses `createTempDir` / `removeTempDir` from `__tests__/_helpers/tmp.ts` and calls `sink.close()` at the end. The new test file does the same.

Repo conventions that apply here:

- Tests use `bun:test` and live in `packages/logixlysia/__tests__/<area>/*.test.ts`.
- Lint is Ultracite (oxlint + oxfmt). oxlint rejects `await` inside a loop (`no-await-in-loop`), `.then(a, b)` and a `.then` callback that returns nothing, in tests too: use recursion and `async`/`await`. Lint rules are never disabled and the lint config is never edited to pass. Comments only for a non-obvious why; never an issue number, plan number or change story in a comment.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` ship inside Elysia's npm package and are not rules of this repository. `turbo` may append a block to the root `AGENTS.md` when it runs; never commit that change (`git checkout -- AGENTS.md`).
- A name of another logging library must not appear in code, tests, changesets or commit messages.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| New test file | `cd packages/logixlysia && bun test __tests__/output/file-sink-batching.test.ts` | all pass |
| File sink and plugin tests | `cd packages/logixlysia && bun test __tests__/output __tests__/plugin` | 0 fail |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 (lint with the changeset check, typecheck, build, tests with coverage) |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/output/file-sink.ts` (`write`, `flushAfter`, `flush`, `close` only)
- `packages/logixlysia/__tests__/output/file-sink-batching.test.ts` (create)
- `.changeset/file-sink-batches-waiting-lines.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `flushBatch`, `writeAll`, `ensureOpen`, `maybeRotate` and `src/output/rotation-manager.ts`: rotation and archiving are unchanged.
- A cap on batch size. Memory held is the same as today (today the same lines sit in many small batches); one batch is one `Buffer`.
- `apps/docs/content/features/log-rotation.mdx` and `file-logging.mdx`: no documented behaviour changes ("`maxSize` is checked after" a write batch stays true).
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, lint config.

## Git workflow

- Branch `improve/p19b-283-file-sink-batching` from `origin/main` (`git switch -c improve/p19b-283-file-sink-batching origin/main`). If your dispatcher already created it, stay on it.
- One commit with the test, the fix and the changeset: `perf(output): write lines that wait for the file in one batch`. Lower case after the colon; the body, in plain prose wrapped at 72 columns, says that a batch closed one microtask after its first line, so on a server each request's line became its own write queued behind the last, and gives the 500-line slow-disk numbers. Example subject from this repo: `perf(output): stop log writes waiting for a rotated file's compression`.
- NO attribution trailers of any kind (no `Co-Authored-By`, no "Generated with" line), and no mention of AI, agents, assistants, plans or plan numbers in any commit, file or changeset.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request; your dispatcher does.

## Steps

### Step 1: Write the failing test

Create `__tests__/output/file-sink-batching.test.ts` with this content (prototyped at `1f3f0d3`; it lints and typechecks):

```ts
import { expect, test } from 'bun:test'
import type { FileHandle } from 'node:fs/promises'
import { open, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { FileSink } from '../../src/output/file-sink'
import { getFileSink } from '../../src/output/file-sink'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

type SinkWrite = (
  this: FileHandle,
  data: string | Buffer,
  offset?: number,
  length?: number
) => Promise<{ bytesWritten: number }>

interface HeldWrites {
  /** How many times the sink called `FileHandle.write`. */
  calls: () => number
  /** Lets the held first write reach the file. */
  release: () => void
}

// Holds the sink's first write until `release()`, the way a slow disk would,
// and counts every write call.
const withHeldFirstWrite = async (
  run: (sink: FileSink, filePath: string, held: HeldWrites) => Promise<void>
): Promise<void> => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'batching.log')
  const sink = getFileSink(filePath)
  try {
    const probe = await open(filePath, 'a')
    const prototype = Object.getPrototypeOf(probe) as { write: SinkWrite }
    await probe.close()
    const { write: realWrite } = prototype
    const gate: PromiseWithResolvers<void> = Promise.withResolvers()
    let calls = 0
    prototype.write = async function write(data, ...args) {
      calls += 1
      if (calls === 1) {
        await gate.promise
      }
      return realWrite.call(this, data, ...args)
    }
    try {
      await run(sink, filePath, { calls: () => calls, release: gate.resolve })
    } finally {
      prototype.write = realWrite
      gate.resolve()
    }
  } finally {
    await sink.close()
    await removeTempDir(dir)
  }
}

const nextMacrotask = (): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  setImmediate(resolve)
  return promise
}

// Writes lines `from` to `to`, one per macrotask, as one request each would.
const writeOnePerMacrotask = async (
  sink: FileSink,
  from: number,
  to: number,
  written: Promise<void>[]
): Promise<void> => {
  if (from > to) {
    return
  }
  written.push(sink.write(`line ${from}\n`, {}))
  await nextMacrotask()
  await writeOnePerMacrotask(sink, from + 1, to, written)
}

test('lines that arrive while a write is in flight go out in one write', async () => {
  await withHeldFirstWrite(async (sink, filePath, held) => {
    const written = [sink.write('line 0\n', {})]
    await nextMacrotask()
    await writeOnePerMacrotask(sink, 1, 50, written)
    held.release()
    await Promise.all(written)

    expect(held.calls()).toBe(2)
    const expected = Array.from({ length: 51 }, (_, index) => `line ${index}\n`)
    expect(await readFile(filePath, 'utf-8')).toBe(expected.join(''))
  })
})

test('a line resolves only once its bytes are in the file', async () => {
  await withHeldFirstWrite(async (sink, filePath, held) => {
    const first = sink.write('first\n', {})
    await nextMacrotask()
    let secondDone = false
    const second = (async () => {
      await sink.write('second\n', {})
      secondDone = true
    })()
    await nextMacrotask()
    expect(secondDone).toBe(false)

    held.release()
    await first
    await second
    expect(await readFile(filePath, 'utf-8')).toBe('first\nsecond\n')
  })
})
```

Run `bun run format` afterwards so oxfmt settles line breaks.

**Verify**: `cd packages/logixlysia && bun test __tests__/output/file-sink-batching.test.ts` → `1 pass, 1 fail`. The failing test is the first, with `Expected: 2` and `Received: 51`. The second test passes before and after the change; it guards that a line never resolves early. Say in your report what you saw.

### Step 2: Keep the batch open until its write starts

In `src/output/file-sink.ts`:

1. In `write`, replace

   ```ts
       this.pendingBatch = batch

       queueMicrotask(() => {
         this.pendingBatch = null
         this.flushChain = this.flushAfter(this.flushChain, batch)
       })

       return promise
   ```

   with

   ```ts
       this.pendingBatch = batch
       this.flushChain = this.flushAfter(this.flushChain, batch)

       return promise
   ```

2. In `flushAfter`, close the batch after the previous one settles and before this one is written:

   ```ts
     private async flushAfter(
       prior: Promise<void>,
       batch: PendingBatch
     ): Promise<void> {
       await settle(prior)
       // Lines that arrived while the previous batch was being written joined
       // this one; close it now so later lines start the next batch.
       this.pendingBatch = null
       await this.flushBatch(batch)
     }
   ```

   At this point `this.pendingBatch` is always `batch`: only one batch is pending at a time, and a new one is only created when `pendingBatch` is `null`. `await settle(prior)` always yields at least one microtask, so lines written in the same tick as the first still join the batch, as today.

**Verify**: `cd packages/logixlysia && bun test __tests__/output/file-sink-batching.test.ts` → `2 pass, 0 fail`.

### Step 3: Remove the yields the microtask needed

Still in `src/output/file-sink.ts`:

1. In `flush()`, delete the two comment lines and `await Promise.resolve()`, so it begins with `await this.flushChain`. Keep the comment and the `archivesSettled` call after it.
2. In `close()`, delete the three comment lines that start `// Same yield as flush()` and the `await Promise.resolve()` after them, so it begins with `const closed = this.closeAfter(this.flushChain)`. Keep everything after it, including the comments about the handle and the `idle` check.

Do not change anything else in the file.

**Verify**:

- `grep -n "queueMicrotask\|await Promise.resolve()" packages/logixlysia/src/output/file-sink.ts` → no output.
- `cd packages/logixlysia && bun test __tests__/output __tests__/plugin` → 0 fail. In particular `file-sink-lifecycle.test.ts` ("flush() resolves after a write issued in the same tick is on disk", "lines written before, during and after close() keep their order", "a write issued while close() runs is released by the next close") and `race-condition.test.ts` must pass unchanged.
- `bun run typecheck` → exit 0.

If any lifecycle test fails here but passed after Step 2, restore the two yields with a corrected comment (for example `// Lets a same-tick write() reach the chain first.`) and rerun; if it still fails, STOP.

### Step 4: Changeset

Create `.changeset/file-sink-batches-waiting-lines.md`:

```md
---
'logixlysia': patch
---

The log file sink now writes every line that arrived while the previous write was in progress in one write. Before, only lines logged in the same tick were batched, so on a server each request's line became its own write, and on a slow disk the queue of pending writes grew for as long as requests came in. Line order and when each line's write resolves are unchanged.
```

**Verify**: `bun run lint` → exit 0.

Commit.

### Step 5: Full checks

Run `bun run check` → exit 0. If `turbo` appended a block to the root `AGENTS.md`, run `git checkout -- AGENTS.md`. Then `git status --short` → prints nothing.

## Test plan

- `__tests__/output/file-sink-batching.test.ts` (new), modelled after `__tests__/output/file-sink-short-write.test.ts`:
  - 51 lines written one per macrotask while the first write is held go out in 2 writes, in order (fails today with 51 writes);
  - a line written while an earlier write is held does not resolve until its own bytes are written.
- Every test in `__tests__/output` and `__tests__/plugin` keeps passing unchanged; they cover rotation inside a batch, short writes, close and flush ordering, and same-tick writes.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "queueMicrotask" packages/logixlysia/src/output/file-sink.ts` prints nothing
- [ ] `cd packages/logixlysia && bun test __tests__/output/file-sink-batching.test.ts` reports `2 pass`, `0 fail`
- [ ] `cd packages/logixlysia && bun test __tests__/output __tests__/plugin` reports `0 fail`
- [ ] `.changeset/file-sink-batches-waiting-lines.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only the three in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- `src/output/file-sink.ts` lines 67-101 or 244-270 do not match the excerpts (the code has drifted; plan 231's rotation-off-the-chain change is already in the excerpt).
- Step 1's first test passes before Step 2, or fails with a number other than 51.
- After Step 2 the first new test reports more than 2 write calls.
- An existing test in `__tests__/output` or `__tests__/plugin` fails after Step 3 and still fails with the yields restored. Do not change what it asserts.
- The fix appears to need a change in `flushBatch`, `maybeRotate` or `rotation-manager.ts`.

## Maintenance notes

- A batch can now be as large as everything logged while one write was in flight. `maxSize` is checked after each batch, so a file can pass `maxSize` by up to one batch before it rotates. On a healthy disk a batch is a few lines; on a stalled disk it holds what today sits in many small batches.
- If a later change needs per-batch work that must see only a few lines (a size cap per write, a per-batch header), add the cap in `write` when it pushes onto `pendingBatch`, not by restoring the microtask.
- A reviewer should check that `pendingBatch` is cleared only in `flushAfter`, after `settle(prior)` and before `flushBatch`, and that `close()`'s `idle` check still reads `this.pendingBatch === null`.
