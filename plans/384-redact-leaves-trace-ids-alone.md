# Plan 384: `autoRedact` does not mask a trace or span id that happens to look like a card number

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/utils/redact.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22-384-redact-leaves-trace-ids-alone`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

A span id is 16 hex characters. About one in 1,800 is all digits, and a 16-digit run that has a card network's prefix and passes the Luhn check is masked as a card number. Measured: of 200,000 random all-digit 16-character span ids, 7,453 (3.7%) were masked, and `redact({ context: { span_id: '4532015112830366' } })` returns `span_id: '[REDACTED]'`. Such a line keeps its trace but loses its span in OTLP, Datadog and Sentry. Datadog's decimal trace and span ids (up to 20 digits) run the same risk more often.

## Current state

`packages/logixlysia/src/utils/redact.ts` has no exemption for trace keys (`grep -n "span_id\|trace_id\|traceparent" packages/logixlysia/src/utils/redact.ts` prints nothing). Card masking lives around `CARD_NETWORKS` and `hasCardNetworkShape`; string values are masked by `redactString` / `redactText`, called from `walker.value` for every string whatever key it sits under.

The keys the adapters read ids from are in `packages/logixlysia/src/adapters/shared.ts`, function `traceIds`: read it and use exactly the key names it reads (both the snake_case and camelCase forms, and the places it looks: top level and `context`). The `traceparent` header value (`00-<32 hex>-<16 hex>-<2 hex>`) is logged when an app logs headers.

## Scope

In: `packages/logixlysia/src/utils/redact.ts`, a new test file `packages/logixlysia/__tests__/utils/redact-trace-ids.test.ts`, `apps/docs/content/configuration.mdx` (one sentence where built-in patterns are listed), a changeset. Out: the card rule itself, `adapters/shared.ts`, user `redactPatterns` and `redactKeys` (they still apply to these keys).

## Steps

1. Test first: under each key name `traceIds` reads, a value that is only an id (16 or 32 hex characters, or 1 to 20 decimal digits) comes back unchanged, including `'4532015112830366'`. A `traceparent` value comes back unchanged. Free text under the same key (`'card 4532015112830366 declined'`) is still masked: the exemption is for a value that is an id and nothing else. The same digits under another key (`orderRef`) are still masked. A user pattern (`rules.patterns`) and a user key (`rules.keys: ['span_id']`) still mask the value. Red on the old source for the first case.
2. Implement in the walker (record, map, error own properties): when the key is a trace key and the value is a string that matches the id shape, keep it without running the built-in value patterns. Compile the key set and the value expression once at module level. Do not slow the common path: check the key only after the cheap test that the value is a string.
3. Add the docs sentence.
4. `cd packages/logixlysia && bun test __tests__/utils` passes; run `bun run bench` only if you changed code on the path every string takes, and report the numbers before and after.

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
