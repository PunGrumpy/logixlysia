# Plan 353: The exit tests assert the documented bound, not an exact number of rounds

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- packages/logixlysia/__tests__/adapters/shared.test.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: tests · **Depends on**: none
- **Branch**: `improve/p21-353-exit-tests-assert-the-bound-they-document`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

`main` went red on a docs-only commit: Validate run 49580970056 failed "an onDropped that logs to the same adapter still lets the process exit" with `sent:4` where the test wants `sent:3`. A sibling, "entries beyond the waiting bound are dropped once the exit budget is spent", failed once on CI with `sent:6`. An auditor reproduced the second at about 2 in 100 runs with 40 copies running at once, and 0 in 120 alone.

The cause is a design choice, not a defect. `resetIfStillRunning` in `src/adapters/shared.ts:~806` uses an unref'd 1 ms timer to notice that the process kept running, and on a loaded machine a socket that takes longer than 1 ms to close looks the same. The extra rounds still end at the exit window (`EXIT_SEND_WINDOW_MS`, 10 s). Earlier passes considered a longer gap and rejected it. So the tests promise more than the code does.

## Scope

In: `packages/logixlysia/__tests__/adapters/shared.test.ts` only. Out: `src/`. No changeset.

## Steps

1. Reproduce: run the two scripts' tests under load (for example 40 copies of the generated script at once) and record the failure rate before the change.
2. List every `test.concurrent` in that file that asserts an exact count (`sent:N`, `requests:N`, `dropped:...`) that depends on how many exit rounds run. `sent:3` at ~1341 and the four-line output at ~1675 are two. A count fixed by the number of entries logged, such as `sent:9`, is not one; leave those alone.
3. For each, pick the smallest change that keeps the test able to fail for the bug it names:
   - "an onDropped that logs...": the bug is a process that never exits or sends without end. Assert a small range (`/^sent:[3-9]\n$/u`), the exit code and the elapsed limit, as the neighbour "a beforeExit listener that logs every time" already does.
   - "entries beyond the waiting bound...": the bug is an entry over the bound that is neither sent nor reported. Assert the invariant: every logged entry is either counted as sent or reported dropped (6 in total), at least one drop is `queue-full` when the budget was spent, and the process exits 0. If a budget that starts over legitimately sends all six, run this one serially (`test` instead of `test.concurrent`) and keep the exact output.
4. Prove each changed test still catches its bug: break the matching guard in `src/adapters/shared.ts` by hand, see the test fail, restore. Report which line you broke.
5. Run the file 5 times, and the two scripts under the load of step 1. Report failures before and after.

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
