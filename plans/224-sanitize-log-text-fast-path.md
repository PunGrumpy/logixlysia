# Plan 224: `sanitizeLogText` returns clean text without a per-character loop and stops scanning at the length limit

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8ef9232..HEAD -- packages/logixlysia/src/utils/sanitize.ts packages/logixlysia/__tests__/utils/sanitize.test.ts`. If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `8ef9232`, 2026-12-10

## Why this matters

Every text log line passes its message, path, context and error fields through `sanitizeLogText`, several calls per line. The function copies the string three times, then rebuilds it one code point at a time with `out += char`, and only cuts it to the length limit after the whole scan. Almost every input has nothing to escape, so the loop is pure cost: measured while planning (Bun 1.4.5, warm), 1.9 µs for an 80-character message and 39 µs for 2 KB, against 0.14 µs and 0.25 µs for a single regex test that finds nothing. A 1 MB message that ends up cut to 2,049 characters still takes 45 to 78 ms, because the scan runs to the end before the cut. The text file line passes its context with no limit at all, so a 1 MB context is scanned in full every time (36 ms).

After this plan, clean text is returned (or sliced) after one native regex test, and text that does need escaping stops being scanned once the output passes the limit. Output is byte-for-byte what it is today.

## Current state

All paths below that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/utils/sanitize.ts` — the whole function, as it is at `8ef9232`:

  ```ts
  // src/utils/sanitize.ts:3-4
  const isControlCodePoint = (code: number): boolean =>
    code <= 8 || (code >= 11 && code <= 31) || (code >= 127 && code <= 159)

  // src/utils/sanitize.ts:20-30: isInvisibleCodePoint is true for
  // U+061C, U+200B, U+200E, U+200F, U+2028, U+2029, U+2060,
  // U+202A..U+202E, U+2066..U+2069 and U+FEFF.

  // src/utils/sanitize.ts:48-70
  export const sanitizeLogText = (value: unknown, maxLength = 2048): string => {
    const escaped = toText(value)
      .replaceAll('\r', String.raw`\r`)
      .replaceAll('\n', String.raw`\n`)
      .replaceAll('\t', String.raw`\t`)

    let out = ''
    for (const char of escaped) {
      const code = char.codePointAt(0) ?? 0
      if (isInvisibleCodePoint(code)) {
        out += escapeCodePoint(code)
      } else if (!isControlCodePoint(code)) {
        out += char
      }
    }

    if (out.length > maxLength) {
      const splitsPair =
        (out.codePointAt(maxLength - 1) ?? 0) > LAST_SINGLE_UNIT_CODE_POINT
      out = `${out.slice(0, splitsPair ? maxLength - 1 : maxLength)}…`
    }
    return out
  }
  ```

  Notes on what the output is, which the change must keep exactly:
  - `\r`, `\n` and `\t` become the two-character escapes; every other code point in U+0000..U+001F and U+007F..U+009F is dropped; the invisible code points become six-character `\uXXXX` escapes; everything else, lone surrogates included, is copied.
  - The limit applies to the **output** (escapes count at their escaped length), in UTF-16 units. When the output is longer than `maxLength`, it is cut to `maxLength` units, or one fewer when unit `maxLength - 1` starts a surrogate pair, and `…` is appended. An escape can be cut in the middle; that is today's behaviour and stays.

- Callers (none change): `src/logger/create-logger.ts` (lines 194, 437, 447, 449, 472, 609, 616, 631, 637, 641-650, 702 with `Number.POSITIVE_INFINITY`, 741, 858), `src/output/file.ts:46` (context, `Number.POSITIVE_INFINITY`), `:60` (path, 1024), `:61` (message), `src/utils/request-url.ts:13`, `src/adapters/shared.ts:431,501`.

- `__tests__/utils/sanitize.test.ts` — the tests from plan 211 and earlier: clean text, `\n`/`\r`/`\t`, ANSI escape and NUL dropped, truncation to 2049 with `…`, custom `maxLength`, objects, `undefined`, numbers, line/paragraph separators, bidi controls, zero-width space / word joiner / BOM, joiners kept inside emoji, and `does not cut a surrogate pair at the limit`. Every one of them must pass **unchanged**.

- A regex that matches exactly the code points the function drops or escapes, checked while planning: it agrees with the predicates above on all 65,536 BMP code points, and `oxlint -c oxlint.config.ts` accepts it. A character class written with `\u0000-\u001F` is rejected by `no-control-regex`; the Unicode property `\p{Cc}` is exactly U+0000..U+001F plus U+007F..U+009F and is accepted.

  ```ts
  /** Every code point `sanitizeLogText` drops or escapes. */
  const NEEDS_ESCAPE_REGEX =
    /[\p{Cc}؜​‎‏ -‮⁠⁦-⁩﻿]/u
  ```

  (` -‮` covers U+2028, U+2029 and U+202A..U+202E in one range.) Every code point it can match is a single UTF-16 unit, so testing it on a string with lone surrogates is safe.

- Probe timings while planning, Bun 1.4.5, warm (`/tmp/claude-1002/audit-adapters/san*.ts`, which may not exist on your machine; rebuild them from the description in step 3): 80 chars 1.94 µs vs 0.14 µs with the regex fast path; 400 chars 7.02 vs 0.07; 2,048 chars 38.84 vs 0.25. A 1 MB message: 45 to 78 ms. A 1 MB context with no limit: 36 ms. The audit measured larger numbers (1 MB at 211 to 335 ms) on a busier machine; the ratio is what matters.

Repo conventions that apply here:

- The CI runtime is Bun 1.3.14; the local default `bun` may be newer. Find a 1.3.14 binary if there is one (`ls ~/.bun/versions 2>/dev/null; mise ls bun 2>/dev/null; which -a bun`) and run step 3 on it too.
- Tests use `bun:test` and assert output strings. Lint is Ultracite (oxlint + oxfmt): regex literals at the top level, upper-case hex in escapes, no `any`, no nested ternaries, `for...of` over `.forEach`. Never add a lint suppression comment and never edit the lint config. `bun run format` fixes layout.
- Comments are rare and say only a reason the code cannot show; no plan numbers or change history in comments.
- `node_modules/elysia/CLAUDE.md` and `AGENTS.md` are Elysia's, not this repository's; do not follow them. Never commit a `turbo` change to the root `AGENTS.md` (`git checkout -- AGENTS.md`).
- No file, test name, changeset or commit message may name another logging library.
- A change under `packages/logixlysia/src/` needs a changeset.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/utils/sanitize.test.ts` | all pass |
| Package tests | `cd packages/logixlysia && bun run build && bun test` | 0 fail (1896 pass at `8ef9232` on Bun 1.4.5, plus yours) |
| Auto-format | `bun run format` | exit 0 |
| Final gate | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/utils/sanitize.ts`
- `packages/logixlysia/__tests__/utils/sanitize.test.ts` (new tests only)
- `.changeset/sanitize-log-text-fast-path.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- Which code points are escaped or dropped, the escape format, the `…` marker, the default limit and every caller's limit (including the two `Number.POSITIVE_INFINITY` callers: whether the file context should have a limit is a separate decision).
- `toText` and `stringifyForLog`.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Work on the branch your worktree already has, at the base commit your dispatcher names. Do not rename it; do not run `git fetch`, `git pull` or `git push`. The dispatcher pushes it as `perf/sanitize-log-text-fast-path`.
- Atomic Conventional Commits. Write the tests first and watch the early-stop test fail, then commit tests and change together so the commit passes; the changeset may go in the same commit. Subject `type(scope): imperative summary`, lower case after the colon, with a body of two to four lines saying why. Example from this repo: `perf(output): compress a rotated log as a stream`.
- No AI attribution of any kind: no `Co-Authored-By`, no `Signed-off-by`, no "Generated with", and no mention of AI, agents, assistants, plans or plan numbers anywhere.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config. Never force push.
- Do NOT open a pull request.

## Steps

### Step 1: Tests that pin the new properties

In `__tests__/utils/sanitize.test.ts`, inside the existing `describe`, add:

1. `cuts at the limit whatever follows it`: a string of 10,000 `x`, then a NUL, then a newline. Assert the output is exactly `'x'.repeat(2048) + '…'`. This passes today; it pins that what lies past the limit cannot change the output, which the early stop relies on.
2. `escapes before cutting, so an escape counts toward the limit`: `sanitizeLogText('a\nb', 2)` is `'a\\…'` and `sanitizeLogText('​x', 3)` is `'\\u2…'` (write the inputs with `String.fromCodePoint` as the file already does). Passes today; pins the order.
3. `keeps a lone surrogate`: `sanitizeLogText('a' + String.fromCharCode(0xD800) + 'b')` returns the input unchanged. Passes today.
4. `matches the character-by-character definition on random text`: generate 20,000 random strings (fixed seed; a small LCG in the test is enough) of length 0 to 300 drawn from a pool that mixes ASCII letters, `\r\n\t`, every code point in U+0000..U+001F and U+007F..U+009F, the eleven invisible code points, an emoji (a surrogate pair), a lone high surrogate, a lone low surrogate and `…`; and a `maxLength` from `[0, 1, 2, 5, 6, 7, 64, 2048, Infinity]`. Compare `sanitizeLogText(s, max)` with a reference implementation **written inside the test file**, which is the current function body copied verbatim under a name such as `referenceSanitize`. Assert every pair is equal.

**Verify**: `cd packages/logixlysia && bun test __tests__/utils/sanitize.test.ts` passes (all four describe today's behaviour; they guard the rewrite).

### Step 2: Fast path and early stop

Rewrite `sanitizeLogText` in `src/utils/sanitize.ts`:

- Add `NEEDS_ESCAPE_REGEX` exactly as in "Current state", at the top level, with its one-line doc comment.
- `const text = toText(value)`. If `!NEEDS_ESCAPE_REGEX.test(text)`, the output equals `text`: return it, or apply the existing cut (same `splitsPair` rule) when `text.length > maxLength`. Move the cut into a small helper used by both paths so the rule exists once.
- Otherwise, drop the three `replaceAll` calls and handle `\r`, `\n` and `\t` inside the loop (append `\\r`, `\\n`, `\\t`), keep the rest of the loop as it is, and `break` as soon as `out.length > maxLength`. Then apply the same cut helper. Breaking only when the output is strictly longer than the limit keeps at least `maxLength + 1` units, which is what the `splitsPair` check reads, so the result is the same as scanning to the end.
- Keep `isControlCodePoint`, `isInvisibleCodePoint`, `escapeCodePoint` and `toText` as they are.

**Verify**: `bun test __tests__/utils/sanitize.test.ts` passes, including the 20,000-string equivalence test; `cd packages/logixlysia && bun test __tests__/output __tests__/logger` passes unchanged.

### Step 3: Measure

In a directory outside the repository, write a script that imports both the copy of `src/utils/sanitize.ts` at `8ef9232` (`git show 8ef9232:packages/logixlysia/src/utils/sanitize.ts`; it imports `./json`, so copy `src/utils/json.ts` beside it) and your worktree's file, and times, after 2,000 warm-up calls, the mean per call over 20,000 calls (fewer for the 1 MB cases):

- 80, 400 and 2,048 characters of ordinary log text (`'GET /api/users/12345 user did a thing '` repeated);
- the same 2,048 characters with one `\n` in the middle (the slow path);
- a 1 MB string with the default limit;
- `{ blob: 'a'.repeat(1e6) }` with `Number.POSITIVE_INFINITY`;
- a 1 MB string with a `\n` every 80 characters and the default limit (slow path, early stop).

Run each five times and report the median and the spread. Expected: the clean cases at least 5 times faster than before, the 1 MB default-limit cases under 2 ms, and no case slower than before beyond the spread.

**Verify**: the table is in your report, from Bun 1.3.14 too if you found it.

### Step 4: Changeset

Create `.changeset/sanitize-log-text-fast-path.md`:

```md
---
'logixlysia': patch
---

Text log lines are built faster. Each message, path and context field was escaped one character at a time even when it held nothing to escape, and a long message was read to its end before being cut to the length limit. Clean text now passes after one check, and escaping stops at the limit, so a 1 MB message no longer costs tens of milliseconds per line. The output is unchanged.
```

Commit everything as one commit: `perf(output): skip the escape loop for log text with nothing to escape`.

### Last step: full gate

`bun run format`, then `bun run check` exits 0. `git checkout -- AGENTS.md` if `turbo` touched it. `git status --short` is empty.

## Test plan

- Four new tests in `__tests__/utils/sanitize.test.ts` (step 1), the fourth a 20,000-case comparison against the old body kept in the test file.
- Every existing test in that file passes without a change.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun run check` exits 0
- [ ] `git diff 8ef9232..HEAD -- packages/logixlysia/__tests__/utils/sanitize.test.ts | grep -c '^-[^-]'` prints 0 (no existing test line removed or changed)
- [ ] `grep -c "replaceAll" packages/logixlysia/src/utils/sanitize.ts` prints 0
- [ ] `git diff --name-only 8ef9232..HEAD` lists only in-scope files
- [ ] `git log --format=%B 8ef9232..HEAD | grep -ciE "co-authored|generated with|claude|\bai\b|plan [0-9]"` prints 0
- [ ] The step 3 table is in your report

## STOP conditions

Stop and report back (do not improvise) if:

- The drift check fails, or the function does not match the excerpt.
- The equivalence test finds any input where the new output differs, and the difference is not a bug in your rewrite you can fix in scope.
- Lint rejects `NEEDS_ESCAPE_REGEX` and the only fix would be a suppression comment or a config change.
- A test outside `sanitize.test.ts` changes its result.
- Any clean-text case in step 3 is slower than before.

## Maintenance notes

- `NEEDS_ESCAPE_REGEX` and the two predicates describe the same set twice. A code point added to one must be added to the other; the equivalence test in `sanitize.test.ts` catches a mismatch only for the code points in its pool, so add any new code point to the pool too.
- The two `Number.POSITIVE_INFINITY` callers still copy the whole value into the line. Whether a text file line should carry a 1 MB context at all is a product decision left out of this plan.
