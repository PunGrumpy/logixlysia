# Plan 397: Count retention keeps the newest rotated files when two have the same timestamp

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/output/rotation-manager.ts`. A mismatch with the excerpts below is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22b-397-count-retention-keeps-the-newest-on-a-tie`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

With `maxFiles: n` the file sink keeps the `n` newest rotated files and deletes the rest. "Newest" is decided by the file's modification time alone. Two rotations inside one clock tick give two files the same time, and then which one is deleted depends on the order the directory listing returned them. On this machine two files written back to back had equal `mtimeMs` 96 times in 200. With `maxFiles: 1` the newest archive can be deleted and the older one kept. It also failed CI on `main` once: run 50087992283, job "Test on Elysia rc", test `count retention keeps the newest of rotations queued behind a compression`.

## Current state

`packages/logixlysia/src/output/rotation-manager.ts`:

```ts
// :116-118, the rotated name ends in a monotonic counter
const baseRotated = getRotatedFileName(filePath, new Date())
const rotated = `${baseRotated}-${process.hrtime.bigint()}`
// :140, a compressed archive takes its source's times
await fs.utimes(archivePath, source.atime, source.mtime)
// :203, retention
stats.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
toDelete = stats.slice(retention.value)
```

The archive is the rotated name plus `.gz`. Read how `rotated` (the list being ranked) is collected just above `:192`, and whether a rotated name can lack the counter (files written by an older version). Tests: `__tests__/output/file-sink-lifecycle.test.ts:~771`, `__tests__/output/*rotation*.test.ts`.

## Scope

In: `src/output/rotation-manager.ts`, tests under `__tests__/output`, a changeset. Out: the rotated file name format, age-based retention, compression.

## Steps

1. Test first, red on `main`'s source and not by luck: create three rotated files through the sink or by name, force equal modification times with `fs.utimes`, run count retention with `maxFiles: 1`, and assert the file with the highest counter survives. Repeat with `.gz` names. Shuffle creation order so the directory order cannot make the test pass.
2. When two files have the same `mtimeMs`, rank by the counter at the end of the rotated name (before `.gz`), compared as `BigInt`. A name without a counter ranks as older than one with a counter. `process.hrtime.bigint()` restarts with the process, so the counter breaks ties only; the modification time stays the first key.
3. Run the flaky test named above 20 times.

## Changeset (patch)

Say that with `maxFiles`, two rotations in the same instant no longer risk deleting the newer file.

## Delivery

Follow the Delivery section of `plans/390-trace-and-span-ids-are-not-masked-as-cards.md`. It is the same for every plan in this set.
