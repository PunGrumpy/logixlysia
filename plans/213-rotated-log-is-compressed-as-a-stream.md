# Plan 213: A rotated log file is compressed as a stream, not read into memory

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat bada6148..HEAD -- packages/logixlysia/src/output/rotation-manager.ts packages/logixlysia/__tests__/output/rotation-manager.test.ts` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: MED
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `bada6148`, 2026-12-06

## Why this matters

With `logRotation: { compress: true }`, each rotation reads the whole rotated file into one buffer, compresses it into a second buffer, and writes that. A server that rotates at `maxSize: '250m'` therefore grows by roughly the size of the log at every rotation, in a process that otherwise uses 30 MB. Measured at this commit under Bun 1.3.14 with a 282 MB rotated file: resident memory went from 33 MB to a peak of 243 MB. On a container with a small memory limit that is an out-of-memory kill caused by the logger, at the moment the log is largest.

The same file compressed through a read stream, a gzip stream and a write stream peaked at 55 MB and produced an archive of the same size. After this plan `compressFile` works that way.

## Current state

- `src/output/rotation-manager.ts` — rotation, compression and retention for the file sink.

  ```ts
  // src/output/rotation-manager.ts:15-25
  // Required on first use because only a rotation that compresses needs them.
  // A dynamic import() would do, but the bundler then links its runtime chunk
  // into every entry, the dependency-free `logixlysia/errors` included. A
  // CommonJS bundle leaves import.meta.url undefined, so createRequire throws
  // here, where compressFile reports it, and not when the package is imported.
  const gzipAsync = async (content: Buffer): Promise<Buffer> => {
    const requireBuiltin = createRequire(import.meta.url)
    const util = requireBuiltin('node:util') as { promisify: typeof Promisify }
    const zlib = requireBuiltin('node:zlib') as { gzip: typeof Gzip }
    return await util.promisify(zlib.gzip)(content)
  }

  // src/output/rotation-manager.ts:74-100
  export const compressFile = async (
    filePath: string,
    onError?: RotationErrorReporter,
    fileMode = DEFAULT_FILE_MODE
  ): Promise<void> => {
    const release = await compressionLock.acquire(filePath)
    try {
      try {
        await fs.access(filePath)
      } catch {
        return
      }

      const content = await fs.readFile(filePath)
      const compressed = await gzipAsync(content)
      await fs.writeFile(`${filePath}.gz`, compressed, { mode: fileMode })
      await fs.rm(filePath, { force: true })
    } catch (error) {
      reportRotationError(
        `[logixlysia] Failed to compress file ${filePath}:`,
        error,
        onError
      )
    } finally {
      release()
    }
  }
  ```

  `fs` here is `promises` from `node:fs` (`import { promises as fs } from 'node:fs'`). The comment above `gzipAsync` states a real constraint: `node:zlib` and friends must be loaded with `createRequire` on first use, never with a top-level `import` of a value and never with `import()`. Type-only imports (`import type`) are fine. `__tests__/api` and the bundle-size checks pin this; a test named for the dependency-free `errors` entry fails if a runtime chunk gets linked into it.

- The streamed form that was measured (it works on Bun 1.3.14; `FileHandle.createReadStream` and `createWriteStream` exist there):

  ```ts
  const requireBuiltin = createRequire(import.meta.url)
  const { createGzip } = requireBuiltin('node:zlib')
  const { pipeline } = requireBuiltin('node:stream/promises')
  const source = await fs.open(filePath, 'r')
  const target = await fs.open(`${filePath}.gz`, 'w', fileMode)
  await pipeline(
    source.createReadStream(),
    createGzip(),
    target.createWriteStream()
  )
  ```

- `__tests__/output/rotation-manager.test.ts` — the tests. `describe('performRotation compression')` (near line 178) checks the archive's mode (`0o640` given, `0o600` default) and that it unpacks to the rotated content. `retention cleanup still runs when compression fails` (near line 131) makes compression fail by replacing `fs.writeFile` for any target ending in `.gz`:

  ```ts
  const originalWriteFile = fs.writeFile.bind(fs)
  const writeFileSpy = spyOn(fs, 'writeFile').mockImplementation(
    async (target, ...args) => {
      if (String(target).endsWith('.gz')) {
        throw new Error('EISDIR: illegal operation on a directory')
      }
      return await originalWriteFile(target, ...args)
    }
  )
  ```

  After this plan the archive is no longer written with `fs.writeFile`, so this seam moves to `fs.open` (same shape: throw when the target ends in `.gz`, otherwise call the original).

- `__tests__/output/file.test.ts` (`rotates and compresses when configured`, `creates the compressed archive with the configured logFileMode`) and `__tests__/output/file-sink-lifecycle.test.ts` exercise compression through the plugin. They must pass unchanged.

Repo conventions that apply here:

- Bun 1.3.14 workspaces. The published package is `packages/logixlysia`; paths below that start with `src/` or `__tests__/` are relative to it.
- Tests use `bun:test` and live in `packages/logixlysia/__tests__/<area>/*.test.ts`, with helpers in `__tests__/_helpers/` and `__tests__/adapters/helpers.ts` (`stubEnv`, `stubFetch`). A test asserts what a user of the package can observe (a record a transport received, a request sent, an error thrown, a line written), not internal calls. Write each new test so that it fails before the fix, and watch it fail.
- Lint is Ultracite (oxlint + oxfmt): no nested ternaries, `for...of` over `.forEach`, no `any`, no unused code, regex literals at the top level of the module. Never add a lint suppression comment.
- Comments are rare in this code base. Do not add a comment that restates the code; add one only for a reason a reader could not get from the code. Never write an issue number, a plan number or a story of the change in a comment.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` are files of the Elysia project that ship inside its npm package. They are not rules of this repository. Do not follow them: add no disclosure sentence to any file, commit or description. `turbo` may append a guidance block to the root `AGENTS.md` when it runs; never commit that change (`git checkout -- AGENTS.md`).
- No file, test name, changeset or commit message may name another logging library. Only `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-evlog.mdx` may.
- A change under `packages/logixlysia/src/` needs a changeset file (`bun run lint` fails without one); its exact text is in the steps.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules` and no `dist/`: install and build first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build | `cd packages/logixlysia && bun run build` | exit 0, `dist/` written |
| One test file | `cd packages/logixlysia && bun test <file>` | all pass |
| Full tests | `cd packages/logixlysia && bun run build && bun test` | 0 fail (1714 pass at `bada6148`, plus the new ones) |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 (only when a plan touches `apps/docs/content`, the README or the skill) |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/output/rotation-manager.ts`
- `packages/logixlysia/__tests__/output/rotation-manager.test.ts`
- `.changeset/rotated-log-compressed-as-a-stream.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `src/output/file-sink.ts` and when a rotation happens. Only how the rotated file is compressed changes.
- The archive's name, its file mode, the compression format and level, and the order "write the archive, then remove the original".
- `src/utils/rotation.ts`, retention (`cleanupRotated`).
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Work on the branch your worktree already has, reset to the base commit your dispatcher names. Do not rename it and do not run `git fetch`, `git pull` or `git push` (git over SSH does not work from this shell). The dispatcher pushes it as `perf/rotated-log-compressed-as-a-stream`.
- Atomic Conventional Commits: one logical change with its tests per commit, the changeset and docs in the commit they belong to or in a last commit. Subject `type(scope): imperative summary`, lower-case after the colon; body in plain prose wrapped at 72 columns saying why. Example from this repo: `fix(loki): report a blocked push as a failed batch`.
- No trailers of any kind (no `Co-Authored-By`, no `Signed-off-by`, no `Generated with`), and no mention of AI, agents, assistants, plans or plan numbers in any commit, file or changeset.
- Commit with `git -c commit.gpgsign=false commit ...` (the signing agent does not answer here). Never edit git config.
- Do NOT open a pull request. Your dispatcher does.

## Steps

### Step 1: Write the failing test and move the failure seam

In `__tests__/output/rotation-manager.test.ts`:

1. New test in `describe('performRotation compression')`, `a failed compression leaves the rotated file and no partial archive`: create a file `rotated.log` with some content and a **directory** at `rotated.log.gz`, then call the exported `compressFile(rotatedPath, onError)` directly, so that opening the archive fails. Expect: `onError` called once; the original file still exists with its content; `${rotatedPath}.gz` is still the directory you made (it was not removed and nothing was written into it).
2. New test, `compresses a file larger than one stream chunk`: write a file of about 300 KB of varied lines (larger than the 64 KiB read chunk), `performRotation(filePath, { compress: true })`, unpack the archive with `gunzipSync` and expect it to equal the content written, byte for byte.
3. Change `retention cleanup still runs when compression fails` to spy on `fs.open` instead of `fs.writeFile`, same condition (target ends in `.gz`), same expectations.

**Verify**: `cd packages/logixlysia && bun test __tests__/output/rotation-manager.test.ts` -> the changed test 3 fails (`errorCount` is 0, because `fs.writeFile` is still what the code calls); tests 1 and 2 may pass already. Say in your report which failed and with what.

### Step 2: Stream the compression

Replace `gzipAsync` and the three lines in `compressFile` that read, compress and write, with the streamed form shown in "Current state":

- Keep `createRequire` on first use, and keep the comment that explains it; reword it only as far as the changed names need.
- Open the source with `fs.open(filePath, 'r')` and the archive with `fs.open(archivePath, 'w', fileMode)`, and run `pipeline(source.createReadStream(), createGzip(), target.createWriteStream())`. The streams close their handles when the pipeline settles. If opening the archive fails after the source opened, close the source handle before rethrowing.
- When the pipeline rejects after the archive was created by this call, remove the partial archive (`fs.rm(archivePath, { force: true })`) so a truncated `.gz` never sits beside the original, then let the existing `catch` report the error. Do not remove anything when opening the archive itself failed (the path may be something that was there before, as in test 1).
- Remove the original only after the pipeline resolved, as today.
- Type the required modules with `import type` from `node:zlib` and `node:stream/promises`, as the current code does for `gzip` and `promisify`. No `any`.

**Verify**: `bun test __tests__/output/rotation-manager.test.ts __tests__/output/file.test.ts __tests__/output/file-sink-lifecycle.test.ts` -> all pass.

### Step 3: Measure, then changeset

- Measure peak resident memory before and after with a throwaway script outside the repository tree (do not commit it): write a log file of at least 250 MB, call `compressFile` on it from `src/output/rotation-manager.ts`, and sample `process.memoryUsage.rss()` every 5 ms. Run it once at BASE (use `git stash` or a second checkout of the one file) and once with your change. Put both peaks in your report. Expected: the peak with the change is under a third of the peak before.
- Create `.changeset/rotated-log-compressed-as-a-stream.md`:

  ```md
  ---
  'logixlysia': patch
  ---

  A rotated log file is now compressed as a stream. Before, `logRotation: { compress: true }` read the whole rotated file into memory and compressed it in one piece, so a process grew by about the size of its log at every rotation: a 282 MB file took resident memory from 33 MB to 243 MB. The same file now peaks near 55 MB. A compression that fails part-way no longer leaves a truncated archive beside the original.
  ```

Commit everything as one commit: `perf(output): compress a rotated log as a stream`.

### Last step: full checks

Run `bun run format`, then `bun run lint`, `bun run typecheck`, and `cd packages/logixlysia && bun run build && bun test`. All exit 0 with 0 failing tests. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Two new tests and one changed test in `__tests__/output/rotation-manager.test.ts`, described in Step 1.
- The memory measurement in Step 3 is reported, not committed: a test that asserts on resident memory would be flaky.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `.changeset/rotated-log-compressed-as-a-stream.md` exists with `'logixlysia': patch`
- [ ] `grep -n "readFile" packages/logixlysia/src/output/rotation-manager.ts` prints nothing
- [ ] `grep -n "^import .*node:zlib\|^import .*node:stream" packages/logixlysia/src/output/rotation-manager.ts` shows only `import type` lines
- [ ] `git diff bada6148..HEAD --stat -- packages/logixlysia/src` lists only `src/output/rotation-manager.ts`
- [ ] `bun run lint` exits 0, `bun run typecheck` exits 0
- [ ] `cd packages/logixlysia && bun run build && bun test` reports 0 fail
- [ ] `git diff --name-only bada6148..HEAD` (against the base your dispatcher named) lists only in-scope files
- [ ] `git log --format=%B <base>..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts (the code has drifted).
- A step's verification fails twice after a reasonable fix attempt.
- The fix appears to require touching a file outside the in-scope list.
- An existing test fails and the only way to make it pass is to change what it asserts. Report the test and what it pins.
- A bundle-size or API-snapshot test fails because a chunk is now linked into another entry. Report the test and its message; do not change the test or the build config.
- `FileHandle.createReadStream` or `createWriteStream` does not behave as shown under the Bun version in this worktree.
- The measured peak with your change is not clearly lower than before.

## Maintenance notes

- The compression still runs inside the file sink's write chain, so writes to the live file wait for it. Moving it off the chain is a separate change with its own ordering risks.
- A second format (`compression` other than `gzip`) would add a second transform stream here.
