# Plan 231: Writes to a rotated log go on while the old file is compressed and cleaned up

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`. This is the riskiest plan of its set: it changes when work on a shared file path happens. Read the whole plan, and `plans/213-rotated-log-is-compressed-as-a-stream.md` for the compression it builds on, before you start.
>
> **Drift check (run first)**: `git diff --stat 8ef9232..HEAD -- packages/logixlysia/src/output/file-sink.ts packages/logixlysia/src/output/rotation-manager.ts packages/logixlysia/src/output/keyed-mutex.ts packages/logixlysia/__tests__/output/ apps/docs/content/features/log-rotation.mdx`. If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: M
- **Risk**: MED
- **Depends on**: none (plan 213, streamed compression, is merged at `8ef9232`)
- **Category**: perf
- **Planned at**: commit `8ef9232`, 2026-12-10

## Why this matters

With `logRotation: { compress: true }`, the batch that crosses `maxSize` closes the file, renames it, compresses it and runs retention, all inside the per-path write chain, before its own write promise resolves and before any later line may be written. Every line logged in that window waits for gzip to read the whole rotated file. Measured while planning (Bun 1.4.5, `maxSize: '200m'`, about 208 MB rotated): a one-line write issued just after the rotating batch waited 525 ms; the audit measured 2,178 ms on a busier machine. Request handlers that await their log line, and shutdown, sit behind it.

Only the rename and the reopen need the chain: they decide which file the next line goes to. Compression and retention work on files the sink no longer writes. After this plan they run in the background, one rotation after another per log path, and `flush()`, `close()` and the shutdown helpers wait for them, so nothing is lost or left half-written when the process ends cleanly.

## Current state

All paths below that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/output/file-sink.ts` (284 lines) — one `FileSinkImpl` per resolved path, kept in the module-level `sinks` map.

  ```ts
  // src/output/file-sink.ts:57-60
  // Serializes flush and rotation work per path: every batch (and the
  // rotation it may trigger) is chained onto this so at most one holder of
  // the file handle is doing I/O at a time.
  private flushChain: Promise<void> = Promise.resolve()

  // src/output/file-sink.ts:102-124
  private async flushBatch(batch: PendingBatch): Promise<void> {
    const options = this.latestOptions
    const text = batch.lines.join('')
    try {
      await this.ensureOpen(options)
      await this.maybeRotate(options, 'interval')
      await this.ensureOpen(options)
      const handle = this.handle as FileHandle
      await this.writeAll(handle, Buffer.from(text))
    } catch (error) {
      for (const resolver of batch.resolvers) { resolver.reject(error) }
      return
    }
    await this.maybeRotate(options, 'size')
    for (const resolver of batch.resolvers) { resolver.resolve() }
  }

  // src/output/file-sink.ts:211-232, the end of maybeRotate
      const { handle } = this
      this.handle = null
      this.bytesWritten = 0
      this.openedAt = Date.now()
      await handle?.close()
      await performRotation(
        this.filePath,
        rotation,
        options.onRotationError,
        options.logFileMode
      )
    } catch (error) {
      this.rotationFailed = true
      if (options.onRotationError) {
        options.onRotationError(error)
      } else {
        console.error(`[logixlysia] Failed to rotate log file ${this.filePath}:`, error)
      }
    }

  // src/output/file-sink.ts:235-258
  async flush(): Promise<void> {
    await Promise.resolve()
    await this.flushChain
  }
  async close(): Promise<void> {
    await Promise.resolve()
    const closed = this.closeAfter(this.flushChain)
    const step = settle(closed)
    this.flushChain = step
    await closed
    const idle = this.flushChain === step && this.pendingBatch === null
    if (idle && sinks.get(this.filePath) === this) {
      sinks.delete(this.filePath)
    }
  }

  // src/output/file-sink.ts:278-284
  export const flushAllFileSinks = async () => { await Promise.allSettled([...sinks.values()].map(sink => sink.flush())) }
  export const closeAllFileSinks = async () => { await Promise.allSettled([...sinks.values()].map(sink => sink.close())) }
  ```

  A closed sink is removed from `sinks`, and `getFileSink` then makes a new `FileSinkImpl` for the same path. So work that must be waited for across sinks of one path cannot live only on one sink instance.

- `src/output/rotation-manager.ts` (219 lines):

  ```ts
  // :59
  const compressionLock = createKeyedMutex()
  // :88-102 rotateFile(filePath): stat; '' when empty or missing; otherwise
  //   rename to `${getRotatedFileName(filePath, new Date())}-${process.hrtime.bigint()}`
  //   and return that path.
  // :104-128 compressFile(filePath, onError?, fileMode?): under compressionLock
  //   for filePath; return if the file is gone; gzipFile(filePath, `${filePath}.gz`, fileMode);
  //   fs.rm(filePath); errors go to reportRotationError, never thrown.
  // :150-194 cleanupRotated(filePath, retention, onError?): lists rotated files with
  //   getRotatedFiles (raw and `.gz` alike), count retention keeps the newest
  //   `value` by mtime, time retention deletes those older than `value` ms;
  //   delete failures go to reportRotationError.

  // :196-219
  export const performRotation = async (
    filePath: string,
    config: LogRotationConfig,
    onError?: RotationErrorReporter,
    fileMode = DEFAULT_FILE_MODE
  ): Promise<void> => {
    const rotated = await rotateFile(filePath)
    if (!rotated) {
      return
    }
    const shouldCompress = config.compress === true
    if (shouldCompress) {
      const algo = config.compression ?? 'gzip'
      if (algo === 'gzip') {
        await compressFile(rotated, onError, fileMode)
      }
    }
    if (config.maxFiles !== undefined) {
      const retention = parseRetention(config.maxFiles)
      await cleanupRotated(filePath, retention, onError)
    }
  }
  ```

  `performRotation`'s only caller in `src/` is `file-sink.ts:216`; `__tests__/output/rotation-manager.test.ts` calls it directly in its retention and compression tests.

- `src/utils/rotation.ts:6-7`: `ROTATED_SUFFIX_REGEX = /^\.\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}(?:-\d{3})?(?:-\d+)?(?:\.gz)?$/u`, so a raw rotated file and its `.gz` both count as rotated files.

- `src/output/keyed-mutex.ts` — `createKeyedMutex()` with `acquire(key)` returning a release function; same-tick callers chain in call order.

- `src/output/shutdown.ts:45-75` — `flushAll` calls `flushAllFileSinks()`; the stop path calls `closeAllFileSinks()` inside `untilSettledOrAborted(..., deadline.signal)`. `src/index.ts:1134` calls `closeAllFileSinks()` too.

- Why a background step needs its own ordering, which the chain gives for free today: if rotation N is still compressing when rotation N+1 renames the live file, a count-retention cleanup that lists the directory sees N's raw file and its half-written `.gz` as two files, and with `maxFiles: 1` it ranks by mtime, where N+1's raw file (last written before its rename) can be older than N's `.gz` (written during compression). It would then delete N+1's raw file before N+1 is compressed: the newest log lost. The design below rules this out; test 4 in step 1 pins it.

- Tests that constrain this work, read them before you start:
  - `__tests__/output/rotation-manager.test.ts` — retention (`count retention keeps only the newest maxFiles rotated files`, `retention cleanup still runs when compression fails`) and compression (mode, content, partial archive removed, large file). They call `performRotation` and `compressFile` directly and must pass unchanged.
  - `__tests__/output/file-sink-lifecycle.test.ts` — `flush()`/`close()` ordering, the registry, and `a rotation during close() keeps every line in place (compress: true|false)` near line 276, which reads the archives after `closeAllFileSinks()`. Must pass unchanged.
  - `__tests__/output/file.test.ts` — `rotates and compresses when configured` (line 43) and `creates the compressed archive with the configured logFileMode` (line 452) await one `logToFile` call and then expect the `.gz` to exist.
  - `__tests__/output/interval-rotation.test.ts` — `time retention removes the archive…` (line 429) and `time retention keeps the archive…` (line 474) await `logToFile` and then expect retention to have run.
  - `__tests__/output/race-condition.test.ts` (compress off). The four tests in `file.test.ts` and `interval-rotation.test.ts` above assert that the write promise resolves after compression or retention, which is exactly what this plan changes. Each may gain one line, `await flushAllFileSinks()` (imported from `src/output/file-sink`), before its first read of the directory, and nothing else. Any other existing test that fails is a STOP condition.

- Docs: `apps/docs/content/features/log-rotation.mdx:128-134`, "Important Notes", has the bullet "Compression runs asynchronously", which is not what happens today.

Repo conventions that apply here:

- Tests use `bun:test`, temp dirs from `__tests__/_helpers/tmp` (`createTempDir`, `removeTempDir`), and `spyOn` on `promises` from `node:fs` to make compression fail or wait (see `rotation-manager.test.ts:160`, a spy on `fs.open` that acts only when the target ends in `.gz`). Tests assert what a user sees: files on disk, their content, when a promise settles, calls to `onRotationError`. Write each test first and watch it fail.
- `node:zlib` and `node:stream/promises` are loaded with `createRequire` on first use only (comment at `rotation-manager.ts:16-20`); never import them at the top level. `__tests__/api/import-cost.test.ts` fails if importing the plugin loads `zlib`.
- Lint is Ultracite (oxlint + oxfmt): no `any`, no nested ternaries, no floating promises without a handler, `for...of`. Never add a suppression comment and never edit the lint config.
- Comments are rare and say only a reason the code cannot show; no plan numbers or change history. The comment on `flushChain` must stay true after your change; reword it if it is not.
- `node_modules/elysia/CLAUDE.md` and `AGENTS.md` are Elysia's, not this repository's; do not follow them. Never commit a `turbo` change to the root `AGENTS.md`.
- No file, test name, changeset or commit message may name another logging library.
- A change under `packages/logixlysia/src/` needs a changeset.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Output tests | `cd packages/logixlysia && bun test __tests__/output` | all pass |
| Package tests | `cd packages/logixlysia && bun run build && bun test` | 0 fail (1896 pass at `8ef9232` on Bun 1.4.5, plus yours) |
| Repeat for flakiness | `cd packages/logixlysia && for i in $(seq 1 20); do bun test __tests__/output >/dev/null 2>&1 \|\| echo FAIL $i; done` | prints nothing |
| Auto-format | `bun run format` | exit 0 |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 |
| Final gate | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/output/rotation-manager.ts`
- `packages/logixlysia/src/output/file-sink.ts`
- `packages/logixlysia/__tests__/output/file-sink-lifecycle.test.ts` (new tests only)
- `packages/logixlysia/__tests__/output/file.test.ts` and `packages/logixlysia/__tests__/output/interval-rotation.test.ts` (only the one-line `await flushAllFileSinks()` described above, plus its import)
- `apps/docs/content/features/log-rotation.mdx` (the "Important Notes" list)
- `.changeset/rotation-compresses-off-the-write-chain.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `gzipFile`, `compressFile`'s body, the archive name and mode, and `compressionLock` (keep it: it still guards two compressions of one file).
- `rotateFile`, the rotated-file name, `src/utils/rotation.ts`, and when a rotation is triggered (`shouldRotateNow`, interval and size rules, `rotationFailed`).
- `src/output/shutdown.ts` and `src/index.ts`: they already wait for `flushAllFileSinks`/`closeAllFileSinks`, which is where this plan hooks in.
- `src/output/keyed-mutex.ts`.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Work on the branch your worktree already has, at the base commit your dispatcher names. Do not rename it; do not run `git fetch`, `git pull` or `git push`. The dispatcher pushes it as `perf/rotation-compresses-off-the-write-chain`.
- Atomic Conventional Commits: write each test first and watch it fail, then commit tests and change together so every commit passes; docs and changeset in a last commit. Subject `type(scope): imperative summary`, lower case after the colon, body of two to four lines saying why. Example from this repo: `perf(output): compress a rotated log as a stream`.
- No AI attribution of any kind: no `Co-Authored-By`, no `Signed-off-by`, no "Generated with", and no mention of AI, agents, assistants, plans or plan numbers anywhere.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config. Never force push.
- Do NOT open a pull request.

## Steps

### Step 1: Tests that describe the new timing

All in `__tests__/output/file-sink-lifecycle.test.ts`, in a new `describe('compression and retention off the write chain')`. Each uses a temp dir, `getFileSink`, and a gate: a `spyOn(fs, 'open')` on `promises` from `node:fs` that, when the target ends in `.gz`, waits on a `Promise.withResolvers()` you control and then calls the original; restore the spy in `finally`. Use `logRotation: { compress: true, maxSize: '1k' }` and a first write of more than 1 KiB so it rotates. Race every `await` that the held gate could block today against a 1-second timeout that resolves to `'timeout'`, and always release the gate in `finally`, so a test fails instead of hanging the suite.

1. `a write after a rotating batch does not wait for compression`: hold the gate. `await` the rotating write, then `await` a second write `'next\n'`, each raced against a 1-second timeout that resolves to the string `'timeout'`; both must resolve before the timeout. The live file then holds `next`. Release the gate, `await sink.flush()`, and the directory holds exactly one `.gz` that unpacks to the first write, and no raw rotated file.
2. `flush() waits for a compression in progress`: hold the gate; after the rotating write resolved, call `sink.flush()` and record when it settles; after `await nextTurn()` a few times (import exists at line 12) it has not settled; release the gate; it settles and the `.gz` exists.
3. `close() waits for a compression in progress`: the same with `sink.close()`; also `closeAllFileSinks()` resolves only after the `.gz` exists.
4. `count retention never deletes a rotation still waiting to be compressed`: `logRotation: { compress: true, maxFiles: 1, maxSize: '1k' }`. Hold the gate. Write three batches of more than 1 KiB, each with a distinct marker line (`first`, `second`, `third`), awaiting each, so three rotations are queued behind the held gate. Release, `await sink.flush()`. Exactly one rotated file remains, it is a `.gz`, and it unpacks to the `third` batch.
5. `a failed compression is reported and later writes go on`: make the `.gz` open throw (as `rotation-manager.test.ts:160` does) instead of waiting; pass `onRotationError`. The rotating write and a later write both resolve; after `await sink.flush()`, `onRotationError` was called once and the raw rotated file is still there.
6. `waiting is per path, not per sink instance`: hold the gate; rotate through sink `a`; start `a.close()` without awaiting it; then `const b = getFileSink(filePath)` and `await b.write('later\n', options)`, which resolves; `b.flush()` raced against a 200 ms timeout gives `'timeout'`; release the gate; `await` the close and the flush; the `.gz` exists. (`b` may be the same object as `a` while `a` is still closing; the assertions hold either way.)

**Verify**: `cd packages/logixlysia && bun test __tests__/output/file-sink-lifecycle.test.ts`: tests 1, 2, 3, 4 and 6 fail today, because the rotating write itself waits for the held gate; test 5 passes. Record the failures for your report.

### Step 2: Split rotation into the chain part and the background part

In `src/output/rotation-manager.ts`:

- One module-level structure per base log path, not per sink instance (sinks of one path come and go, see "Current state"): `const archiveQueues = new Map<string, { tail: Promise<void>; waiting: Set<string> }>()`, keyed by the base `filePath`.
- `export const queueArchive = (filePath, rotated, config, onError?, fileMode = DEFAULT_FILE_MODE): void`:
  - Synchronously add `rotated` to the path's `waiting` set, then chain a task onto the path's `tail`, so archives for one path run one at a time, in rotation order.
  - The task: when `config.compress === true` and the algorithm is gzip, `await compressFile(rotated, onError, fileMode)`; then delete `rotated` from `waiting`; then, when `config.maxFiles` is set, `await cleanupRotated(filePath, retention, onError, waiting)`.
  - The chained promise must never reject: catch anything the task throws and pass it to `reportRotationError` (message `[logixlysia] Failed to archive rotated log ${filePath}:`). When the task is the last one for its path, remove the path's entry from the map so it does not grow.
- `export const archivesSettled = (filePath: string): Promise<void>`: the path's current `tail`, or a resolved promise.
- `cleanupRotated` gains a fourth parameter, `waiting: ReadonlySet<string> = new Set()`. Before ranking or deleting, drop from `rotated` every path that is in `waiting` or is a waiting path plus `.gz`. A file waiting for compression is neither counted nor deleted; the task that compresses it cleans up after it.
- `performRotation` keeps its signature and its tests: `const rotated = await rotateFile(filePath); if (!rotated) return;` then `queueArchive(filePath, rotated, config, onError, fileMode)` and `await archivesSettled(filePath)`. It now has no caller in `src/`; it remains as the direct, awaited form that `rotation-manager.test.ts` exercises. Say so in your report.
- Keep `compressionLock` and `compressFile` as they are.

In `src/output/file-sink.ts`:

- In `maybeRotate`, replace the `await performRotation(...)` call with `const rotated = await rotateFile(this.filePath)` and, when it is not empty, `queueArchive(this.filePath, rotated, rotation, options.onRotationError, options.logFileMode)`. The rename stays inside the chain and inside the existing `try`, so a failed rename still sets `rotationFailed` and is reported as today.
- `flush()`: after `await this.flushChain`, `await archivesSettled(this.filePath)`. A batch flushed by the chain may have queued an archive, which is why the archive wait comes second.
- `close()`: after `await closed`, `await archivesSettled(this.filePath)`, then the existing idle check.
- Reword the `flushChain` comment if it still says rotation work runs on the chain: the chain now carries batches and the rename; compression and retention are queued per path.

**Verify**: `bun test __tests__/output` passes except the four tests named in "Current state" (`file.test.ts:43`, `:452`, `interval-rotation.test.ts:429`, `:474`), and every step 1 test passes. If any other test fails, STOP.

### Step 3: The four tests that awaited the archive on the write

In each of the four tests, add `await flushAllFileSinks()` right after the last `await logToFile(...)` and before the first directory read, and import `flushAllFileSinks` from `../../src/output/file-sink`. Change nothing else in them.

**Verify**: `cd packages/logixlysia && bun test __tests__/output` passes; `git diff 8ef9232 -- packages/logixlysia/__tests__/output/file.test.ts packages/logixlysia/__tests__/output/interval-rotation.test.ts | grep '^[-+][^-+]'` shows only the added `flushAllFileSinks` lines and import changes. Then run the "Repeat for flakiness" command: no failure in 20 runs.

Commit (steps 1 to 3): `perf(output): compress and prune rotated logs off the write chain`.

### Step 4: Measure

With a throwaway script outside the repository (the planning probe, which may not exist on your machine, did this): a sink with `logRotation: { maxSize: '200m', compress: true, maxFiles: 3 }`; write 8 MiB chunks until just below 200 MiB, issue the chunk that crosses it, wait 1 ms, issue a one-line write, and time from the one-line write's call to its resolution. Run at `8ef9232` (a second checkout of the two `src/output` files is enough) and with your change, three times each, and report the times and the spread. Expected: before, hundreds of milliseconds or more; after, a few milliseconds. Then `await sink.close()` and confirm exactly one `.gz` and the live file are in the directory.

**Verify**: the numbers are in your report.

### Step 5: Docs and changeset

- `apps/docs/content/features/log-rotation.mdx`, "Important Notes": replace "Compression runs asynchronously" with a bullet saying that after a rotation, new lines go to the new file at once while the rotated file is compressed and old files are removed in the background, one rotation at a time per log file; and that flushing and closing the logger, including when the app stops, wait for that work, so a clean shutdown never leaves a half-written archive. Do not change the Retention section.
- `.changeset/rotation-compresses-off-the-write-chain.md`:

  ```md
  ---
  'logixlysia': patch
  ---

  With `logRotation: { compress: true }`, lines written right after a rotation no longer wait for the rotated file to be compressed. The rename happens before the next line as before, and compression and `maxFiles` cleanup now run in the background, one rotation at a time per log file. Flushing and closing the logger wait for that work. A write promise now resolves once its line is on disk, which can be before the previous file's `.gz` exists.
  ```

**Verify**: `cd apps/docs && bun run typecheck` exits 0.

Commit: `docs(rotation): say that compression runs after the write continues`.

### Last step: full gate

`bun run format`, then `bun run check` exits 0. `git checkout -- AGENTS.md` if `turbo` touched it. `git status --short` is empty.

## Test plan

- Six new tests in `__tests__/output/file-sink-lifecycle.test.ts` (step 1).
- Four existing tests gain one `await flushAllFileSinks()` line each (step 3); no other existing test changes.
- The whole `__tests__/output` folder passes 20 times in a row.
- The step 4 latency measurement is reported, not committed.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun run check` exits 0
- [ ] `grep -c "performRotation" packages/logixlysia/src/output/file-sink.ts` prints 0
- [ ] `grep -c "queueArchive\|archivesSettled" packages/logixlysia/src/output/file-sink.ts` prints at least 3
- [ ] `git diff 8ef9232..HEAD -- packages/logixlysia/__tests__/output/rotation-manager.test.ts packages/logixlysia/__tests__/output/race-condition.test.ts` is empty
- [ ] `git diff --name-only 8ef9232..HEAD` lists only in-scope files
- [ ] `git log --format=%B 8ef9232..HEAD | grep -ciE "co-authored|generated with|claude|\bai\b|plan [0-9]"` prints 0
- [ ] The flakiness loop printed nothing, and the step 4 numbers are in your report

## STOP conditions

Stop and report back (do not improvise) if:

- The drift check fails, or the code does not match the excerpts.
- Any existing test other than the four named in "Current state" fails after step 2, in particular anything in `rotation-manager.test.ts` or `a rotation during close() keeps every line in place`.
- The flakiness loop shows any failure you cannot trace to your own new test's setup.
- `__tests__/api/import-cost.test.ts` fails (a module started loading `zlib` at import).
- Test 4 of step 1 cannot pass without deleting or not counting files in a way the Retention section of `log-rotation.mdx` does not describe.
- The step 4 measurement does not show the one-line write getting faster.
- You find yourself adding a second queue, a timer or a retry to make ordering work. The single per-path tail is the design; if it is not enough, report why.

## Maintenance notes

- `flush()` now means "every line written and every rotated file archived". A future option that wants "lines only" would need a separate method.
- The archive queue is module-level and keyed by path, like `compressionLock`. Two processes writing one path were never safe and still are not.
- If compressing a very large file outlasts the shutdown deadline, the shutdown helper warns, as it already does when a flush times out, and a process killed at that point can leave a raw rotated file beside a partial `.gz`. That was true before this plan too; cleaning it up at the next start is not part of it.
- `performRotation` survives as the awaited composition for tests. If those tests move to `queueArchive` plus `archivesSettled`, delete it.
