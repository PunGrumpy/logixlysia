# Plan 290: `autoRedact` masks card numbers, not numeric ids, millisecond timestamps or UUIDs

> **Drift check (run first)**: `git diff --stat 612274d..origin/main -- packages/logixlysia/src/utils/redact.ts packages/logixlysia/__tests__/utils/redact.test.ts`. If `redactCardsInRun`, `lastGroupOfCard` or `DIGIT_RUN_REGEX` changed, STOP and report.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: bug
- **Branch**: `improve/p20a-290-cards-not-ids`
- **Planned at**: commit `612274d`, 2026-12-15

## Why this matters

With `autoRedact` on (the `prod` preset turns it on), every string is scanned for Luhn-valid card numbers. A digit run is any `\b\d[\d -]*`, and the hyphen counts as a separator. The last group of a UUID is 12 hex characters; when the tail of a UUID is all digits, or the 4th and 5th groups are digits, the scan joins groups across the hyphen into a 13–19 digit run, and roughly 1 in 7,900 random UUIDs then passes Luhn. Measured: 252 of 2,000,000 `crypto.randomUUID()` values were changed, e.g. `c2b432a3-1d2c-415a-9013-486465219787` → `c2b432a3-1d2c-415a-[REDACTED]`. Request ids (generated with `randomUUID` in `src/middleware/request-id.ts`), order ids in URL paths and ids in context then cannot be searched or joined.

The same check hits plain numeric ids far more often. Any 13–19 digit window that passes Luhn is masked, and about 1 in 10 random digit strings passes Luhn. Measured on `main`: 541 of 5,000 snowflake ids (e.g. `1191168947441893407`), 574 of 5,000 epoch-millisecond strings (e.g. `1734220800000`), 207 of 2,000 numeric 18–19 digit ids. Under `preset: 'prod'` about one record in ten loses its user id, order id or timestamp, and vendor adapters that read `context.userId` then send `[REDACTED]` as the user.

After this plan, a window counts as a card only when it also has a major card network's prefix and length (table below), and a digit run inside a UUID (8-4-4-4-12 hex groups, any case) is never a card. Cards elsewhere in the same string are still redacted.

| Network          | Prefix                        | Lengths    |
| ---------------- | ----------------------------- | ---------- |
| Visa             | `4`                           | 13, 16, 19 |
| Mastercard       | `51`–`55`, `2221`–`2720`      | 16         |
| American Express | `34`, `37`                    | 15         |
| Discover         | `6011`, `644`–`649`, `65`     | 16–19      |
| UnionPay         | `62`                          | 16–19      |
| JCB              | `3528`–`3589`                 | 16–19      |
| Diners Club      | `300`–`305`, `36`, `38`, `39` | 14–19      |

Snowflake ids and epoch-ms values start with `1`, so none can match. A real card from a network not in the table (UATP airline cards, prefix `1`) is no longer masked; that trade is accepted.

## Current state (`packages/logixlysia/`)

- `src/utils/redact.ts:27` `const DIGIT_RUN_REGEX = /\b\d[\d -]*/gu`
- `src/utils/redact.ts:~380-427` `redactCardsInRun(text, offset, whole)` is the `replaceAll` callback; `whole` is the full string and `offset` the run's index in it. `redactCreditCardCandidates = text => text.replaceAll(DIGIT_RUN_REGEX, redactCardsInRun)`.
- `__tests__/utils/redact.test.ts:404` `'keeps a short clean string as written'` covers one fixed UUID only.

## Steps

1. Add tests in `__tests__/utils/redact.test.ts` (follow the `redactString(...)` style there):
   - `c2b432a3-1d2c-415a-9013-486465219787` is kept as written by `redactString`, also inside a sentence and inside a URL path `/orders/c2b432a3-1d2c-415a-9013-486465219787`, and in upper case.
   - A seeded loop: generate a few hundred thousand UUID strings deterministically (e.g. a small LCG or xorshift producing hex, version nibble `4`), assert none changes. Keep the test under ~1 s; if slower, lower the count but make sure it includes at least the fixed example above and a hand-made UUID whose last two groups are all digits and Luhn-valid together (construct one and assert with the existing `passesLuhn` behaviour indirectly: before the fix `redactString` changes it).
   - Snowflake `1191168947441893407`, epoch-ms `1734220800000` and an 18-digit id that passes Luhn (construct one) are kept, alone and inside `job finished at <n>`.
   - One test PAN per network in the table (e.g. Visa `4111111111111111`, Mastercard `5555555555554444` and `2223003122003222`, Amex `378282246310005`, Discover `6011111111111117`, UnionPay `6200000000000005`, JCB `3530111333300000`, Diners `36227206271667`) is still redacted, written plain, with spaces and with hyphens. Prefer adding rows to `__tests__/utils/redact-table.test.ts` if its table shape fits.
   - A card right next to a UUID still goes: `id c2b432a3-1d2c-415a-9013-486465219787 card 4111 1111 1111 1111` keeps the UUID and redacts the card. Run `cd packages/logixlysia && bun test __tests__/utils/redact.test.ts`; the new UUID tests fail on `main`'s source.
2. Fix in `src/utils/redact.ts`. (a) In `lastGroupOfCard`, accept a window only when `passesLuhn` and its digits match a prefix-and-length row of the table; put the table in one small data structure (an array of `{ prefixes: [from, to] ranges, lengths }` or a function `isCardNumberShape(digits, from, to)`), not scattered conditionals. (b) For UUIDs, the smallest change is to skip UUIDs before the digit scan. One way: in `redactCreditCardCandidates`, find UUID spans with a module-level regex such as `/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu` and run the card scan only on the text between them. Another way: in `redactCardsInRun`, return `text` unchanged when the run lies inside a UUID span of `whole`. Pick whichever keeps the hot path cheap for strings with no hyphen (a string with no `-` must not pay for the UUID regex: guard with `text.includes('-')`). Re-run step 1's command; all pass.
3. `bun run check` from the repo root.

## Changeset

`.changeset/cards-not-ids.md`, patch: "`autoRedact` masks a run of digits as a card number only when it has a major card network's prefix and length (Visa, Mastercard, American Express, Discover, UnionPay, JCB, Diners Club), and never inside a UUID. Before, about one numeric id or millisecond timestamp in ten, and about one UUID in eight thousand, passed the card check and was written as `[REDACTED]`."

## Done criteria

- New tests fail on main's `src/`, pass on the branch. `bun run check` exits 0.
- Diff touches only `src/utils/redact.ts`, docs lines that describe card matching,, `__tests__/utils/redact.test.ts` (and `redact-table.test.ts` if used), `.changeset/cards-not-ids.md`.

## STOP conditions

- The fix needs changes outside `redact.ts`.
- An existing redaction test fails after the fix for a reason other than its input being outside the table (a Luhn-valid number with no network prefix, or a UUID-shaped value). Inputs outside the table may be changed to a listed network's test number; list each such change in NOTES.
- A docs page states which numbers count as cards: update it in the same diff (`grep -rn -i 'luhn' apps/docs/content`).

## Out of scope

Other value patterns (emails, IPs, JWTs); `redactKeys` handling (plan 292).

## Delivery (same for every plan in this set)

- Work in your own git worktree. Run `bun install` first; a fresh worktree has no `node_modules`.
- Branch from `origin/main` as `improve/p20a-<nnn>-<slug>` (the plan names it).
- Atomic Conventional Commits that read like a person wrote them, e.g. `test(redact): …` then `fix(redact): …`, or one `fix(...)` commit when the test and fix belong together. **No AI attribution of any kind**: no `Co-Authored-By` trailer, no "Generated with" line.
- Do not mention the reference logging library this repo is compared with in code, comments, commits or the changeset.
- Every diff that touches `packages/logixlysia/` adds `.changeset/<slug>.md`:
  ```
  ---
  'logixlysia': patch
  ---

  <one paragraph, plain English, what a user sees change>
  ```
- Prove the new test fails on `main`'s source: stash or revert only the `src/` change, run the test, see it fail, restore.
- Gate: from the repo root `bun run check` must exit 0 (lint, changeset check, lockfile check, typecheck, build, tests). Never disable a lint rule or edit lint config; change the code until lint passes. Comment only a non-obvious why.
- Do not edit anything under `plans/`. Do not push and do not open a PR; the reviewer does that.
- Report format:
  ```
  STATUS: COMPLETE | STOPPED
  STEPS: per step, done/skipped + command result
  STOPPED BECAUSE: (only if STOPPED)
  FILES CHANGED: list
  RED/GREEN: the test command and its result on main's src and on the branch
  NOTES: deviations, surprises, judgment calls
  ```
