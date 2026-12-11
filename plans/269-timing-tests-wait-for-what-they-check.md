# Plan 269: Timing tests wait for the lines they check, and time bounds leave room for a loaded machine

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat ea9b493..HEAD -- packages/logixlysia/__tests__/plugin/final-line.test.ts packages/logixlysia/__tests__/plugin/multiple-instances.test.ts packages/logixlysia/__tests__/plugin/hook-path-thrown-error.test.ts packages/logixlysia/__tests__/errors/http-error.test.ts packages/logixlysia/__tests__/sampling/glob.test.ts packages/logixlysia/__tests__/utils/sanitize.test.ts packages/logixlysia/__tests__/enrichers/built-ins.test.ts packages/logixlysia/__tests__/_helpers/wait-for.ts` If any of these changed, compare the excerpts below with the live code; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests
- **Planned at**: commit `ea9b493`, 2026-12-11

## Why this matters

Several tests wait a fixed 30 ms for a log line, or bound a pure function by a few milliseconds of wall-clock time. On a loaded machine both fail without any bug. Every executor this session hit them at a load average near 20 on two cores, and `plans/README.md` records the same under "Timing tests with a fixed sleep fail on a loaded two-core machine" in two earlier passes. A red run that means nothing teaches people to rerun until green, which hides real failures. After this plan, the tests wait for the lines they assert on, and each time bound sits far above a loaded run and far below the regression it guards.

## Current state

Paths are relative to `packages/logixlysia/`.

- `__tests__/_helpers/wait-for.ts` exports `waitFor(predicate)`. It polls every 10 ms and resolves when the predicate holds or after one second, so the assertions after it report what went wrong. About 21 test files use it.
- `__tests__/plugin/final-line.test.ts:46-55`: the helper `run(app, path)` sends a request, reads the body, then `await sleep(30)`. It has 43 callers, each followed by `expect(transport).toHaveBeenCalledTimes(N)`. Four more tests `await sleep(30)` after cancelling or aborting a body (around lines 854, 879, 903, 921).
- `__tests__/plugin/multiple-instances.test.ts`: 22 `await sleep(30)` after `app.handle(...)`, each followed by assertions on one or more capture transports.
- `__tests__/plugin/hook-path-thrown-error.test.ts:41-52`: `run(app, path, init?)` ends in `await sleep(30)`; 12 callers, each followed by `toHaveBeenCalledTimes(N)`.
- `__tests__/errors/http-error.test.ts:330-339`: `request(app, path)` ends in `await sleep(30)`. Only two tests read the logged `events`; the rest check the response.
- `__tests__/sampling/glob.test.ts:58-64`: `expect(performance.now() - start).toBeLessThan(50)` for `globToRegExp('/api/*-*.png')` against a 2000-character path. Two single stars make the regex quadratic by design (`[^/]*-[^/]*`); the guard is that it never gets a third.
- `__tests__/enrichers/built-ins.test.ts:188-193`: parses `Version/` + 16 000 digits and bounds it at `< 20` ms. `src/enrichers.ts:167` slices the header to `MAX_USER_AGENT_LENGTH` (512); the Safari pattern `version\/([\d.]+).*safari` is quadratic on the whole header.
- `__tests__/utils/sanitize.test.ts:171-190`: 20 000 seeded random rounds against a reference sanitizer, under the default 5 s timeout.

Measured on this machine at a load average of about 30 (min of 5 runs): two stars on 2000 characters take 20 ms, three stars take 17 s; the Safari pattern takes 0.4 ms on 512 characters and 1.2 s on 16 000; the sanitize test took 6.3 to 9.1 s.

## Commands you will need

| Purpose | Command (from `packages/logixlysia`) | Expected on success |
| --- | --- | --- |
| One file | `bun test __tests__/plugin/final-line.test.ts` | 0 fail |
| Format | `bunx ultracite fix <files>` (repo root) | exit 0 |
| Everything | `bun run check` (repo root) | exit 0 |

## Scope

**In scope**: the seven test files above. **Out of scope**: `src/` (no behavior changes, so no changeset); `wait-for.ts` itself; the other 76 statement-level sleeps in the suite.

## Steps

### Step 1: `run()` in final-line and hook-path-thrown-error waits for a line count

Give `run` two more parameters, `transport` and `lines`, and replace `await sleep(30)` with `await waitFor(() => transport.mock.calls.length >= lines)`. Pass each caller the `N` its next `toHaveBeenCalledTimes(N)` asserts. Special cases in final-line: the group() test that expects 1 line on Elysia 2 and 2 otherwise passes `isElysia2 ? 1 : 2`; the "user onError ... logs with the request id" test passes 2. The two cancelled-body tests wait for `cleaned && calls >= 1`; the disconnect-while-waiting test waits for one line. The "writes the line once when the client disconnects after the stream ended" test waits for its line and then keeps `sleep(30)`, since it checks that no second line appears.

**Verify**: both files → 0 fail.

### Step 2: multiple-instances waits on each test's transports

Add `hasLines(transport, count)` and replace each `sleep(30)` with a `waitFor` on the transports the test asserts lines for. The tail-replay test waits for its message; the app-wide onError test waits for a record whose error is `db down`. The 200-request sampling test waits until some request has lines and every request seen has 3 (`everyRequestHasLines`), which is what it asserts.

**Verify**: file → 0 fail.

### Step 3: http-error waits only where it reads the log

Drop the sleep from `request()`. The two tests that read `events` call `await waitFor(() => events.length >= 1)`.

### Step 4: time bounds

- glob: keep 2000 characters, bound 1000 ms. A third star costs seconds.
- user agent: 64 000 digits, bound 250 ms. Without the 512 cap the parse takes tens of seconds.
- sanitize: 5000 rounds.

**Verify** each guard still catches its bug, then restore `src/`: remove the surrogate check in `src/utils/sanitize.ts:58` → the random-text test fails; remove the `.slice` at `src/enrichers.ts:167` → the user-agent test fails; make each single star `[^/]*[^/]*` in `src/sampling/glob.ts` → the glob test never finishes.

### Step 5: prove it under load

Run the seven files three at a time with four busy loops, three rounds, on `origin/main` and on the branch; compare failure counts.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The load comparison shows failures on `origin/main` and none on the branch
- [ ] `git diff --stat origin/main...HEAD` lists only the seven test files

## STOP conditions

- A `run()` caller has no `toHaveBeenCalledTimes` after it and its line count is not clear from the test.
- A converted test fails alone (not under load) after the change.
- A mutation in Step 4 does not make its test fail.

## Maintenance notes

- A test that asserts a line never appears cannot wait for it; it still needs a fixed window. One remains in these files (final-line, disconnect after the stream ended). 76 statement-level sleeps remain in the suite, most in files this plan does not touch.
- `waitFor` gives up after one second, so a test that expects too many lines now takes a second longer to fail, with the same assertion message.
