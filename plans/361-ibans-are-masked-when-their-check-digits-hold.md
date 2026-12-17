# Plan 361: `autoRedact` masks an IBAN whose length and check digits are right

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- packages/logixlysia/src/utils/redact.ts apps/docs/content/configuration.mdx`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW-MED · **Category**: feature · **Depends on**: 350 (same file)
- **Branch**: `improve/p21-361-ibans-are-masked-when-their-check-digits-hold`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

An IBAN in a log message or a context value is printed in clear today. The migration page gives a regular expression for it, and that expression also masks other uppercase ids: `JP42K9X2M7QZ4H8R`, a ticket id, came out as `[REDACTED]`. An IBAN carries two check digits (ISO 13616, mod 97) and a fixed length per country, so it can be told from an id, the way cards are.

## Current state

`packages/logixlysia/src/utils/redact.ts` runs value patterns over every logged string. A fast path skips text that cannot match, and the file records what each pattern needs. Plan 350 shows the model to follow: a cheap pattern proposes, a check decides. Docs: `### autoRedact`, point 2, in `configuration.mdx`; the redaction row of `comparison.mdx`; the IBAN pattern and the sentences around it on the migration page next to it. Skill and README mentions: `grep -rn "IBAN" apps skills README.md packages/logixlysia/README.md SECURITY*.md`.

## Scope

In: `redact.ts`, its test, those docs, a changeset. Out: phone numbers (a digit run cannot be told from an id), `redactPatterns`.

## Steps

1. Tests first. Masked: one published example per country for at least DE, GB, FR, NL, NO (15, the shortest) and MT (31), compact and in groups of four split by single spaces, inside a sentence, next to punctuation, and in a nested context value. Not masked: a wrong check digit, a right check with the wrong length for the country, an unknown country code, lower case, a run inside a longer word, `JP42K9X2M7QZ4H8R`, UUIDs, hex hashes, and base64 text.
2. Implement: the pattern proposes two capitals, two digits and 11 to 30 capitals or digits, with optional single spaces between groups of four; a table of country lengths from the SWIFT registry and a mod 97 over chunks decide. No BigInt. When text after an IBAN could belong to the match (`DE89... EUR 20`), use the country's length to cut the candidate, not the greedy end.
3. Cost: text without two capitals followed by two digits must not reach the new code. Measure `redactString` before and after on an ordinary 200-character line, on 400 KB of base64 and on 400 KB of repeated `AA00 `. Each stays linear, and the ordinary line within 5%. Report the numbers.
4. Docs: list IBANs with the other patterns, change "no built-in pattern for phone numbers or IBANs" on the comparison page, and leave only the phone pattern in the migration page's sample.

## Changeset (minor)

Say that `autoRedact`, which the `prod` preset turns on, now masks valid IBANs.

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
