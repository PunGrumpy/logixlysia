# Plan 366: A startup error about `logRotation` or `preset` names the option and what it accepts

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/utils/rotation.ts packages/logixlysia/src/config/resolve-options.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: dx · **Depends on**: none
- **Branch**: `improve/p22-366-startup-errors-say-what-is-accepted`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

A wrong `logRotation` value or `preset` throws at startup with a message that repeats the bad value and nothing else: `Invalid size format: 10x`, `Invalid interval format: 10`, `Invalid compression algorithm: zip`, `logixlysia: invalid preset — production`. The user has to open the docs to learn what is accepted. The worst case points the wrong way: `maxFiles: '10'` read from an environment variable reports `Invalid interval format: 10`, which names neither `maxFiles` nor the fact that a count must be a number. The message for `redactKeys` in the same package already names the option, the entry and what was expected; these should match it.

## Current state

`packages/logixlysia/src/utils/rotation.ts`: `parseSize` throws `Invalid size: ${value}` and `Invalid size format: ${value}`; `parseInterval` throws `Invalid interval format: ${value}`; `parseRetention(value: number | string)` throws `maxFiles must be a positive integer, got ${value}` for a bad number and passes every string to `parseInterval`. Read `SIZE_REGEX` and `INTERVAL_REGEX` at the top of the file for the exact units accepted, and write those units in the messages, not units from this plan.

`packages/logixlysia/src/config/resolve-options.ts`: `Invalid compression algorithm: ${logRotation.compression}` (only `'gzip'` is accepted); `logixlysia: invalid preset — ${preset}` (the accepted names are in `VALID_PRESETS`); and the code that wraps rotation errors as `logixlysia: invalid logRotation config — …`. The exemplar to match is the `redactKeys` message in the same file (search `redactKeys`).

Find every caller of `parseSize`, `parseInterval` and `parseRetention` (`grep -rn "parseSize\|parseInterval\|parseRetention" packages/logixlysia/src`) so each message can name the option the value came from (`maxSize`, `interval`, `maxFiles`).

## Scope

In: `packages/logixlysia/src/utils/rotation.ts`, `packages/logixlysia/src/config/resolve-options.ts`, the callers found above only where a parameter must carry the option's name, a new test file `packages/logixlysia/__tests__/config/startup-messages.test.ts`, existing tests that pin the old wording (update the expected text only), a changeset. Out: what is accepted (no new units, no accepting `'10'` as a count), every other error message.

## Steps

1. Test first, in the new file: for each bad value, building the plugin (or calling `resolveOptions`, as the existing tests in `__tests__/config` do) throws a message that contains the option's full name (`logRotation.maxSize`, `logRotation.interval`, `logRotation.maxFiles`, `logRotation.compression`, `preset`), the bad value, and what is accepted. For `maxFiles: '10'` the message says a string is a duration and gives an example, and that a count is the number `10`. For `preset` it lists the names from `VALID_PRESETS`.
2. Change the messages. Keep each to one sentence plus the accepted forms. Build the list of presets from `VALID_PRESETS` so it cannot go stale.
3. Update tests that pinned the old text: `grep -rn "Invalid size\|Invalid interval\|Invalid compression\|invalid preset\|must be a positive integer" packages/logixlysia/__tests__ apps/docs/content skills`. Fix docs that quote an old message.
4. `cd packages/logixlysia && bun test __tests__/config __tests__/utils __tests__/output` passes.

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
