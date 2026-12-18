# Plan 396: Two timing tests stop failing on a busy machine

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/__tests__/_helpers/run-script.ts packages/logixlysia/__tests__/adapters/shared.test.ts packages/logixlysia/__tests__/adapters/datadog.test.ts`. Plan 395 may have added tests to `shared.test.ts`; that is expected.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW (tests only) · **Category**: tests · **Depends on**: none
- **Branch**: `improve/p22b-396-timing-tests-measure-the-child-not-the-runner`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

Two groups of tests measure the test runner's scheduling and not the code.

1. **Exit tests.** `runScript` times a child process from the parent: it starts the clock when the parent first reads the child's stdout and stops it when the parent sees the exit. With about 25 children running side by side the parent is starved, and both ends move. A child that waited 5.2 s by its own clock was reported as 3.4 s. Tests that assert `elapsedMs >= 4500` for a 5 s deadline then fail (4203 and 4466 observed), and `an onDropped that logs to the same adapter` failed on `< 5000` with 5202. That last test is the one recorded as "failed once on CI" in two earlier passes.
2. **Datadog wide record.** `a record with thousands of small fields is trimmed in one pass` asserts the whole create, log, flush and parse of a 20,000-field record takes under 2,000 ms. It failed 2 runs in 4 on a loaded machine (2238 ms, 2514 ms). The bound measures load, and "one pass" is a property that can be counted.

## Current state

`packages/logixlysia/__tests__/_helpers/run-script.ts:20-56`: the child script is prefixed with a synchronous write of a `STARTED` marker; the parent sets `startedAt` on the first stdout chunk and `endedAt` from `proc.exited.then(() => performance.now())`, and returns `elapsedMs: endedAt - startedAt`.

`__tests__/adapters/shared.test.ts`: `elapsedMs` assertions at about `:1244`, `:1345`, `:1364`, `:1566`, `:1601` (`grep -n elapsedMs`). `MAX_EXIT_MS` is 5000.

`__tests__/adapters/datadog.test.ts:593-599`: `const started = performance.now()` ... `expect(performance.now() - started).toBeLessThan(2000)`. The trim is in `src/datadog.ts` (`trimCandidates`); plan 351 made it one pass.

## Scope

In: the three test files above and nothing under `src/`. Out: test concurrency settings, any other timing test, the 5,000 ms per-test timeouts.

## Steps

1. `runScript`: have the child measure itself. Extend the injected prefix so the child records its own clock at the marker and, on `exit`, writes the elapsed milliseconds synchronously to a place the parent reads (a trailing marker line on stdout that `runScript` strips, or fd 3). `elapsedMs` becomes the child's number. A script that calls `process.exit()` or is killed by a signal must still be handled: when the child reports nothing, fall back to the parent's measurement and keep the tests that expect a kill working. No caller of `runScript` changes its call.
2. Check each `elapsedMs` assertion still means what its test says, now that the number is the child's own. Do not loosen a bound; if one is still wrong by its own comment, report it.
3. Datadog: replace the wall-clock bound with a count of the work. Decide what "one pass" means in the code (how many times the whole event, or each field, is serialized) and assert that count for 20,000 fields, for example by counting calls through a spy or by comparing two sizes (20,000 fields must not cost more than a small constant times 10,000). Prove the new assertion fails against the pre-351 behaviour: `git show 7c236e45^:packages/logixlysia/src/datadog.ts` is the old file.
4. Run the two test files five times each while another `bun test` runs beside them, and report the results.

No changeset: nothing shipped changes. Commits: `test(adapters): ...`, one per step group.

## Delivery

Follow the Delivery section of `plans/390-trace-and-span-ids-are-not-masked-as-cards.md`. It is the same for every plan in this set.
