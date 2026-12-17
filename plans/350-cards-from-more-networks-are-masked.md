# Plan 350: `autoRedact` masks Maestro, Mir, RuPay, Verve, Elo and Troy cards again

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- packages/logixlysia/src/utils/redact.ts apps/docs/content/configuration.mdx`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: security (regression in 6.19.0) · **Depends on**: none
- **Branch**: `improve/p21-350-cards-from-more-networks-are-masked`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

Until 6.18 any 13 to 19 digit number that passed the Luhn check was masked. Plan 290 (6.19.0) also asks for a card network's prefix and length, because one numeric id in ten passes Luhn. Its table holds seven networks, so full card numbers from common debit networks (Maestro in Europe, Mir, RuPay in India, Verve in Nigeria, Elo in Brazil, Troy in Turkey) now reach the console, files and transports in clear. Measured with `redactString`: `5018000000000009`, `2200000000000004`, `6070000000000002`, `5061000000000000007`, `6362970000457013` and `9792000000000003` are masked at `612274d` and unmasked at `e0fb511`.

## Current state

`packages/logixlysia/src/utils/redact.ts:~373` holds `CARD_NETWORKS: readonly CardNetwork[]`, entries of `{ name, lengths, prefixes: [first, last][] }`, checked by `hasCardNetworkShape` after `passesLuhn`. Present: Visa, Mastercard, American Express, Discover, UnionPay, JCB, Diners Club. The comment above it says ids and millisecond timestamps start with `1`, which no network uses. Keep that true.

Tests: `packages/logixlysia/__tests__/utils/redact.test.ts`, `describe('redactString: card numbers')` (~line 524), a table test. The list of networks is also written in `apps/docs/content/configuration.mdx` (`### autoRedact`, point 2).

## Scope

In: `src/utils/redact.ts` (the table only), its test, that docs sentence, a changeset, and any other text that lists the networks (`grep -rn "Diners" apps/docs/content skills README.md packages/logixlysia/README.md SECURITY*.md`). Out: the Luhn check, run splitting, UUID skipping, any other pattern.

## Steps

1. Add table tests first: one Luhn-valid number per new network is masked, for each length the network allows that you can build (compute the check digit in a scratch script). Red on `main`.
2. Add the networks. Use narrow, published issuer ranges, not whole leading digits, so ids stay readable:
   - Maestro: `5018`, `5020`, `5038`, `5893`, `6304`, `6759`, `6761`-`6763`; lengths 13 to 19.
   - Mir: `2200`-`2204`; lengths 16 to 19.
   - RuPay: `60`, `81`, `82`, `508`; length 16 (`65` is already Discover's).
   - Verve: `506099`-`506198`, `507865`-`507964`; lengths 16, 18, 19 (`650002`-`650027` falls under `65`).
   - Elo: `506699`-`506778`, `509000`-`509999`, `627780`, `636297`, `636368`; length 16 (its `4...` and `65...` ranges are covered).
   - Troy: `9792`; length 16.
   Check that the sample numbers above are masked. If one is not, report it instead of widening a range beyond a published one.
3. Guard what 290 protected: the existing tests for snowflake ids, millisecond timestamps and UUIDs stay green untouched.
4. Update the docs sentence.

## Changeset (patch)

Say that 6.19.0 stopped masking card numbers from these networks and that they are masked again.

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
