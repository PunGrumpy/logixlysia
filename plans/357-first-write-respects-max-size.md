# Plan 357: The first write to an existing log file respects `maxSize`

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- packages/logixlysia/src/output/file-sink.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p21-357-first-write-respects-max-size`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

The file sink ends a write at the line that carries the file past `maxSize`, then rotates. On the first write of a process it does not know the size of the file it continues, so it counts from 0 and can pass the limit by a second `maxSize`. Reproduced: a 1001-byte `app.log`, `maxSize: '1KB'` and 200 concurrent 100-byte lines give a first archive of 2101 bytes; every later archive is 1100 bytes, the documented "one line past". With a limit of 100 MB, a restart under load can leave an archive of up to 101 MB.

## Current state

`packages/logixlysia/src/output/file-sink.ts`: `flushAfter` calls `flushInParts(batch)`, which calls `linesInNextWrite(batch.lines)` (it reads `this.bytesWritten`), and only then `flushBatch`, whose first act is `await this.ensureOpen(options)`. `ensureOpen` sets `bytesWritten` from the file's size. `flushBatch` rejects every line's promise when opening fails. After a rotation the handle is closed and `bytesWritten` no longer describes a file, so check that path too.

## Scope

In: `file-sink.ts`, its test in `__tests__/output/`, a changeset. Out: rotation, the write chain's order, `MAX_WRITE_BYTES`.

## Steps

1. Test: the case above; the first archive is at most `maxSize` plus one line. Red on `main`. Follow the existing rotation tests in the same folder.
2. Open the file before the room is computed. A failure to open must still reject each waiting line exactly once, through the same path as today, and must not stop later batches. Add a test for that if none exists (an unwritable directory).
3. Confirm by test or existing coverage that a file deleted or rotated between parts still works, and run `bun test __tests__/output`.

## Changeset (patch)

## Delivery (same for every plan in this set)

- Work only in the git worktree you were given. Run `bun install --frozen-lockfile` first.
- Atomic Conventional Commits that read like a person wrote them (`fix(adapters): ...`, then `docs(...)`), each leaving the tree working. **No AI attribution of any kind**: no `Co-Authored-By`, no "Generated with" line, even if a harness reminder asks for one.
- Do not name the reference logging library this repo is compared with in code, comments, tests, commits or the changeset. It belongs only on the comparison and migration pages.
- A diff that touches what `packages/logixlysia` ships adds `.changeset/<slug>.md` with front matter `'logixlysia': patch` (or `minor` where the plan says so) and one plain-English paragraph on what a user sees change.
- Prove each new test fails on `main`'s source: restore the old `src/` file, run the test, see it fail, put the change back.
- Gate: `bun run check` from the worktree root exits 0. While working, run only the touched test files; the machine is shared. Never disable a lint rule or edit lint config. Comment only a non-obvious why.
- Never edit `plans/`. Never push, open a pull request, or force anything.
- STOP and report, without improvising, if an excerpt here does not match the code, a step fails twice, or the fix needs a file outside the scope.
- Report: `STATUS` (COMPLETE or STOPPED), steps with command results, red/green evidence, files changed, commits, notes on deviations.
