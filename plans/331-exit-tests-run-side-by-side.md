# Plan 331: The tests that wait for a process to exit run side by side

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- packages/logixlysia/__tests__/adapters/shared.test.ts packages/logixlysia/__tests__/_helpers`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests / dx
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

The 25 tests added with the exit flush (#850) take 62 s of the suite's 82 s. Each starts a `bun` child with `spawnSync`, which blocks the test runner, so no two children overlap even though they only wait on timers. Every `bun run check` and every CI leg that runs the suite pays for it.

## Current state

- `packages/logixlysia/__tests__/adapters/shared.test.ts:1165` `describe('a process that ends on its own')`: each test builds a script with `exitScript(...)`, then

  ```ts
  const startedAt = performance.now()
  const proc = spawnSync(['bun', '-e', script], { cwd: packageRoot })
  const elapsedMs = performance.now() - startedAt
  expect(elapsedMs).toBeLessThan(MAX_EXIT_MS)
  ```

- `MAX_EXIT_MS = 5000` (line 33) is measured around the spawn, so it includes process startup, which `__tests__/_helpers/child-process.ts` records at up to 9 s on a busy machine.
- `src/adapters/shared.ts:743,754`: `EXIT_SEND_TIMEOUT_MS = 5000`, `EXIT_SEND_WINDOW_MS = 10_000`. Do not change them or make them configurable.

## Scope

**In scope**: that test file and `__tests__/_helpers/`. **Out of scope**: `src/`; what any test asserts about delivery, drops or exit codes.

## Steps

1. Add one async helper that spawns the script with `Bun.spawn`, awaits exit, stdout and stderr, and returns them with an elapsed time that excludes process startup. Have the child report the moment its script starts (for example a wrapper line that writes a marker the parent timestamps). Keep a way to pass the extra `env` and options the current calls use.
2. Move every test in that `describe` to the helper and `test.concurrent`. Do the same for the two retry-backoff child tests just above it if they fit unchanged. Cap concurrency if a loaded machine makes timings unstable, and say what you measured.
3. Keep each elapsed-time bound's meaning: a lower bound still proves the wait happened, an upper bound still proves it is bounded.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts` passes five times in a row, once of them while `bun run typecheck` runs beside it. Report wall time before and after.

## Done criteria

- [ ] Same number of tests in the file, same names
- [ ] For three of the moved tests, breaking the behaviour in `src/adapters/shared.ts` by hand still fails them (restore afterwards; name the three edits in the report)
- [ ] `bun run check` exits 0; also run the file once with `bunx bun@1.3.14 test`

## STOP conditions

- Bun 1.3.14 runs `test.concurrent` differently from 1.4 in a way that makes a test flaky.

## Maintenance notes

Another session's adapter plans edit the same file. Expect a merge of `main` before this lands.

## Git workflow

- Branch `improve/p20c-331-exit-tests-run-side-by-side` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
