# Plan 362: `maxFiles` keeps the newest archives when two were rotated in the same millisecond

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/output/rotation-manager.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22-362-retention-breaks-ties-by-rotation-order`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

Count retention (`logRotation.maxFiles: 3`) sorts the rotated files by modification time and deletes the oldest. Two files rotated within the same clock tick have the same `mtimeMs`, and then the directory listing's order decides which one is deleted, so the newer archive can be the one removed. A burst of logs that passes `maxSize` twice in a few milliseconds does this in production. The same gap makes a test fail now and then on `main`: in CI run 50087992283 the test in `file-sink-lifecycle.test.ts` that expects the archive "third" to survive found "second". A failed run on `main` skips the release job.

## Current state

`packages/logixlysia/src/output/rotation-manager.ts`:

```ts
if (retention.type === 'count') {
  if (stats.length <= retention.value) {
    return
  }
  stats.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
  toDelete = stats.slice(retention.value)
}
```

A rotated file is named in the same file:

```ts
const baseRotated = getRotatedFileName(filePath, new Date())
const rotated = `${baseRotated}-${process.hrtime.bigint()}`
```

and a compressed archive is that name plus `.gz`, given the source's mtime with `fs.utimes`. `process.hrtime.bigint()` grows for the life of one process and starts again in the next, and its decimal text varies in length, so comparing the names as text is wrong; compare the number, and only as a tie-break after `mtimeMs`.

Tests: `packages/logixlysia/__tests__/output/rotation-manager.test.ts` and `file-sink-lifecycle.test.ts` (around the test that writes "second" and "third").

## Scope

In: `packages/logixlysia/src/output/rotation-manager.ts`, a new test file `packages/logixlysia/__tests__/output/retention-order.test.ts`, a changeset. Out: `file-sink.ts`, how files are named, time-based retention, the existing lifecycle test (it must pass unchanged).

## Steps

1. Test first (red on the old source, on every run, not now and then): create rotated files in a temporary directory with names in the real format, give all of them the same mtime with `fs.utimes`, create them in an order where the newest by suffix is not last, run the retention function with a count, and assert that the files with the highest suffixes remain. Include a suffix pair of different lengths (`…-999` and `…-1000`) and a mix of `.gz` and uncompressed names. Model the setup on `rotation-manager.test.ts`.
2. Sort by `mtimeMs` descending, then by the numeric suffix descending (parsed as `BigInt` from the name with any `.gz` removed); a name with no parsable suffix sorts as older than one with a suffix at the same mtime. Put the comparison in a named function.
3. `cd packages/logixlysia && bun test __tests__/output` passes. Run `bun test __tests__/output/file-sink-lifecycle.test.ts` twenty times in a loop and report how many runs passed.

## Changeset

`patch`.

## Delivery (same for every plan in this set)

- Work only in the git worktree you were given. Check out a new branch with the name in Status, from the commit you start on. Run `bun install --frozen-lockfile` first.
- Atomic Conventional Commits that read like a person wrote them (`fix(adapters): ...`, then `docs(...)`), each leaving the tree working. **No AI attribution of any kind**: no `Co-Authored-By`, no "Generated with" line, even if a harness reminder asks for one. If commit signing fails, commit with `git -c commit.gpgsign=false commit`.
- Do not name any other logging library in code, comments, tests, commits or the changeset. Other libraries are named only on the comparison and migration docs pages, which this plan does not touch.
- A diff that touches what `packages/logixlysia` ships (anything under `packages/logixlysia/src` or its README) adds `.changeset/<slug>.md` with front matter `'logixlysia': patch` (or `minor` where the plan says so) and one plain-English paragraph on what a user sees change. A diff that ships nothing (tests, CI, docs site, AGENTS.md) adds no changeset; `bun run lint` tells you if one is missing.
- Put new tests in the new test file the plan names, not at the end of an existing file: several plans of this set run at the same time and touch the same source files, and a shared test file would conflict.
- Prove each new test fails on the old source: `git stash` or restore the old `src/` file, run the test, see it fail, put the change back. Say what you saw.
- Gate: `bun run check` from the worktree root exits 0. While working, run only the touched test files (`cd packages/logixlysia && bun test __tests__/<file>`); the machine is shared. Never disable a lint rule or edit lint config; change the code until `bun run lint` passes (`bun run format` fixes formatting). Comment only a non-obvious why.
- Never edit `plans/`. Never push, open a pull request, or force anything.
- STOP and report, without improvising, if an excerpt here does not match the code, a step fails twice, or the fix needs a file outside the scope.
- Report: `STATUS` (COMPLETE or STOPPED), steps with command results, red/green evidence, files changed, commits (`git log --oneline main..HEAD`), notes on deviations. Claim only what a tool result in your session showed.
