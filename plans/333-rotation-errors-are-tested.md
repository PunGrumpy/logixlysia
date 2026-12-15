# Plan 333: The rotation error reports have tests, and the functions gate follows

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- packages/logixlysia/bunfig.toml packages/logixlysia/__tests__/output packages/logixlysia/src/output`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

When log rotation fails to delete or archive a file, the only sign is the report to `onError`. No test reaches those reports, so they could break unseen while a disk fills. `src/output/file.ts` is also the file that holds the functions coverage gate down.

## Current state

- `src/output/rotation-manager.ts:215-219`: reports `Failed to delete rotated log <path>` for a rejected `fs.rm`. Lines 272-277: reports `Failed to archive rotated log <path>` when `archiveRotated` throws.
- `src/output/file.ts:79`: `onRotationError` passes the error to `config.onError` through the `rotation` reporter; never called in a test. Line 70: early return under `useTransportsOnly` or `disableFileLogging`.
- `packages/logixlysia/bunfig.toml`: `coverageThreshold = { lines = 0.82, functions = 0.80 }`, with a comment naming the weakest files. Bun applies it per file.
- Patterns to follow: `__tests__/output/rotation-manager.test.ts`, `__tests__/output/file.test.ts`.

## Scope

**In scope**: tests under `__tests__/output/`, `bunfig.toml`. **Out of scope**: `src/`; `src/helpers/otel-api.ts` and its tests (another session owns them), so the lines gate stays.

## Steps

1. Through public behaviour (a real temp directory, a real rotation), make a delete fail and an archive fail, and assert `onError` receives the error with sink `rotation` and the path, that the new line was still written, and that a later rotation still works. Prefer a real cause (for example a directory where a file is expected, or an invalid `maxFiles` reaching the archive step) over mocking `fs`. Tests may run as root, so do not rely on file permissions.
2. `logToFile`'s early return under `useTransportsOnly` and `disableFileLogging` (`file.ts:70`) is already decided by `resolveSinks` in `emit`. Cover it with one direct test; do not delete it here.
3. `src/output/index.ts:18-43`: `MAX_TRACKED_PENDING = 1024` bounds the set of in-flight transport promises by dropping the oldest. Removing the bound fails no test. Add one through the plugin's public surface: 1,025 `log()` promises that never settle except the newest 1,024, then assert that a flush resolves because the oldest is no longer waited for.
4. Measure the weakest file's functions coverage on Bun 1.3.14 and 1.4, on Elysia 1.4 and on `elysia@next` (install it in a throwaway copy). Raise `functions` to just under the lowest and update the comment. Leave `lines`.

**Verify**: `bun run check` exits 0; removing each reporter call, and the bound in `watch`, by hand fails a test.

## STOP conditions

- A failure can be triggered only by patching `node:fs`. Report which; do not add a seam to `src/`.

## Git workflow

- Branch `improve/p20c-333-rotation-errors-are-tested` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
