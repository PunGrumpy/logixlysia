# Plan 221: A `redactPatterns` match that includes a key is still masked, and a key block ends only on a private key end line

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git log --oneline -12 | grep -c "mask well-known API key formats and private key blocks"` prints 1, and `grep -c "const redactKeys" packages/logixlysia/src/utils/redact.ts` prints 1. If either does not, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
- **Depends on**: plans/212-auto-redact-masks-vendor-keys-and-private-keys.md
- **Category**: bug, security
- **Planned at**: `a371bbb`, 2026-12-06

## Why this matters

Plan 212 made `autoRedact` mask provider keys and private key blocks before the caller's `redactPatterns` run, so that a pattern which matches a piece of a key cannot leave the rest in the log. That order has a cost nobody caught before the merge: a caller's pattern that matched text _including_ a key no longer matches, because the key is `[REDACTED]` by the time the pattern runs. The part of the match beside the key, which the pattern masked in the last release, is now printed.

The clearest case is an AWS access key id followed by its secret. The id is a built-in key shape. The 40-character secret has no shape of its own, so a team masks the pair with one pattern. On `main` today the id is masked first, the pattern no longer matches, and the secret goes to the log. The change is unreleased: the changeset is still in `.changeset/`.

A second, smaller defect is in the same file. A private key block ends at the first `-----END ` line whatever its label, and at whatever `-----` closes that line. Two inputs then leave key material visible: an end line of another label inside a key that contains `-----`, and an end line with no closing dashes followed by a second private key header on what the code takes for the same line.

## Current state

`packages/logixlysia/src/utils/redact.ts`, in `redactString`:

```ts
let result = textMayHoldKeys ? redactKeys(text) : text

if (patterns !== undefined) {
  for (const pattern of patterns) {
    result = result.replaceAll(pattern, REDACTED_TEXT)
  }
}
```

Before plan 212 the caller's patterns ran on the text as logged (`git show 173bc021^:packages/logixlysia/src/utils/redact.ts`, same function). `replaceAll` needs a global pattern; the config check already guarantees that, so do not add another check.

Reproduction, with the key id built at run time (see "Secrets in tests" below):

```ts
const id = ['AK', 'IA', 'Q7ZX2M9PLT4RW8YB'].join('')
const secret = 'wJalr'.padEnd(40, 'Xq7/')
redactString(`S3 sign failed for ${id}:${secret}`, [
  /A[KS]IA[A-Z0-9]{16}[:/ ][A-Za-z0-9/+=]{40}/g
])
// 173bc021^ : 'S3 sign failed for [REDACTED]'
// a371bbb   : 'S3 sign failed for [REDACTED]:<the 40-character secret>'
```

The same happens with a lookbehind on the id (`(?<=A[KS]IA[A-Z0-9]{16}:)[A-Za-z0-9/+=]{40}`), with a pattern for "a key prefix, then the rest of the token", and with `\b[A-Za-z0-9+/]{40}\b`, whose `\b` fails next to `[REDACTED]`.

`redactPrivateKeyBlocks`, same file:

```ts
const end = text.indexOf(PEM_END, headerEnd)
const endClose =
  end === -1 ? -1 : text.indexOf(PEM_DASHES, end + PEM_END.length)
const endLineCloses =
  endClose !== -1 && !holdsLineBreak(text.slice(end, endClose))
const blockEnd = endLineCloses ? endClose + PEM_DASHES.length : text.length
```

The end line's label is not checked. With `D` standing for five dashes:

- `DBEGIN PRIVATE KEYD\nBODY\nDEND sk-proj-abcDTAIL…` gives `[REDACTED]TAIL…`: the end line of another label closes the block in the middle of what the provider rule would have masked as one key.
- In a JSON-escaped string, where `\n` is two characters and the whole text is one line, `DBEGIN RSA PRIVATE KEYD\nAAAA\nDEND RSA PRIVATE KEY\nDBEGIN EC PRIVATE KEYD\n<body>\nDEND EC PRIVATE KEYD` gives `[REDACTED]BEGIN EC PRIVATE KEYD\n<body>\n…`: the first end line has no closing dashes, the second block's opening dashes close it, and the second block's body is printed.

Probes from the review that found this are in `/Volumes/Dev/Developments/logixlysia-wt/probes-17/review/post-merge/` (`778-cases.ts`, `778-fuzz.ts`, `778-fuzz2.ts`, `778-perf.ts`, and the pre-212 file under `old778/`). Read them; you may copy and adapt them under `/Volumes/Dev/Developments/logixlysia-wt/probes-17/p221/`. Do not edit them in place.

Conventions that apply:

- The CI runtime is Bun 1.3.14 and the local default `bun` is newer. Regex behaviour and timing differ between them. Find the 1.3.14 binary (`ls ~/.bun/versions 2>/dev/null; mise ls bun 2>/dev/null; which -a bun`) and run the probes of step 4 on it too. If you cannot find one, say so in NOTES.
- Top-level regex literals, `for...of`, no `any`, no nested ternaries. `bun run format` fixes layout.
- **Secrets in tests.** A secret scanner reads every commit of the pull request. Never write a whole matchable secret as one literal: no full `AKIA…` id, no `-----BEGIN … PRIVATE KEY-----` line, no three-part JWT. Build them at run time, as `__tests__/utils/redact.test.ts` already does with `pemLine` and `FAKE_JWT`. Before each commit run `git diff --cached | grep -cE "AKIA[A-Z0-9]{16}|BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]+\.eyJ"`; it must print 0.
- No file, test name, changeset or commit message may name another logging library.

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/utils/redact.ts`
- `packages/logixlysia/__tests__/utils/redact.test.ts`
- `.changeset/redact-patterns-match-across-a-key.md` (new)
- `apps/docs/content/configuration.mdx` (the `redactPatterns` paragraph only)
- `SECURITY_MODEL.md` (only if a sentence there is made false)

**Out of scope** (do NOT touch, even though they look related):

- The order of the built-in rules after the caller's patterns, and the rules themselves.
- `mayHoldKey` and the short-text gate.
- The existing changeset `.changeset/auto-redact-masks-vendor-keys.md`.
- Any other deferred redaction finding: a value glued to a key, a key after a word character, PGP blocks, the long bearer token.

## Steps

### Step 1: Failing tests for the caller's patterns

In `__tests__/utils/redact.test.ts` add a `describe` for "a redactPatterns match that includes a key" with at least these cases, each asserting the full output string:

1. The AWS pair above with the pair pattern: output `S3 sign failed for [REDACTED]`.
2. The same text with the lookbehind pattern: the secret is not in the output.
3. A pattern for a key prefix and the rest of a longer token (for example `/ghp_\w+-internal-\w+/g` on a GitHub-shaped token followed by `-internal-<id>`): nothing of the token is in the output.
4. The case plan 212 fixed must stay fixed: a caller's pattern that matches a piece inside a key (a run of digits, `/\d{6,}/g`) on a text with a provider key leaves nothing of the key in the output.
5. A text with a key and a pattern that matches elsewhere in the text: both are masked.
6. A text with no key: the output is exactly what the patterns alone give (compare with a `replaceAll` loop in the test).

**Verify**: `cd packages/logixlysia && bun test __tests__/utils/redact.test.ts` fails on cases 1 to 3 and passes 4 to 6. Record the failure output for the report.

### Step 2: Mask the union

In `redactString`, when the text may hold keys and the caller gave patterns, the result must mask every character that either step masks on the text as logged:

- Collect the key spans on the original text: the private key blocks (the loop already knows `begin` and `blockEnd`) and each provider rule's matches.
- Collect each caller pattern's matches on the original text (`text.matchAll(pattern)`, skip empty matches).
- When there is no key span, keep today's path exactly: the `replaceAll` loop on the text. This is the common case and its cost must not change.
- When there is at least one key span, merge all spans (sort, join the ones that overlap or touch), write one `[REDACTED]` per merged span, and then run the caller's patterns once more over that result with the existing `replaceAll` loop, so a pattern that only matches beside a marker still applies.

The built-in rules that follow run on the result as they do now.

Keep it small: one helper that returns key spans, one that merges spans and builds the string. `redactKeys` may be rewritten on top of the span helper or kept beside it; if both exist, a test must show they agree on the provider keys and blocks the file's tests already use. Do not change what a key is.

Without caller patterns the output must be byte-for-byte what `main` gives. If you rewrite `redactKeys` on spans, note one difference that is allowed: provider rules now run on the original text and not on the text after the block step. Say in NOTES which inputs differ, if your fuzz finds any.

**Verify**: the tests of step 1 pass; `bun test __tests__/utils` passes.

### Step 3: A block ends on a private key end line

In `redactPrivateKeyBlocks`, an end line closes the block only when it is one line and ends in `PRIVATE KEY-----`, the same test the header gets. When the first `-----END ` after the header does not qualify, look at the next one. When none qualifies, the block runs to the end of the text, as it does today for a missing end line. Each end marker is visited once, so the scan stays linear.

Write the tests first, with `pemLine` and the same run-time building as the existing block tests:

1. The other-label case above: nothing of `TAIL…` is in the output.
2. The JSON-escaped two-block case above: nothing of the second block's body is in the output.
3. A well-formed block followed by ordinary text: the text after the end line is kept, exactly as today.
4. Two well-formed blocks with text between them: two markers, the text between them kept.

**Verify**: tests 1 and 2 fail before the change and pass after; 3 and 4 pass before and after.

### Step 4: Differential probes

Under `/Volumes/Dev/Developments/logixlysia-wt/probes-17/p221/` (outside the repository), adapt the review's fuzz so that it compares three versions on the same strings and pattern sets: the pre-212 file (`old778/redact.ts`), `main` at BASE (`git show BASE:packages/logixlysia/src/utils/redact.ts`), and your worktree. At least 300,000 strings, built the way `778-fuzz2.ts` builds them, each with one of its caller-pattern sets, including none.

Report three counts:

- strings where your output shows a secret atom, or part of one, that the pre-212 output masked: the target is 0 for strings with a caller pattern. List up to five examples of any that remain and say why.
- strings where your output shows something `main` at BASE masks: the target is 0.
- strings with no caller pattern where your output differs from BASE at all: the target is 0, except the block-end cases of step 3.

Then run `778-perf.ts` adapted to your file: every shape stays linear from 64 KiB to 1 MiB, and no shape without caller patterns is more than 10% slower than BASE. Add one shape with 1,000 keys and four caller patterns in 1 MiB and report its time.

**Verify**: the three counts and the timing table are in your report, from Bun 1.3.14 if you found it and from the default `bun`.

### Step 5: Docs and changeset

- `apps/docs/content/configuration.mdx`, the `redactPatterns` paragraph: it says keys are masked before your patterns run. Say instead what is now true: built-in key shapes and your patterns are both matched on the text as it was logged, and everything either one matches is masked, so a pattern that covers a key and the text beside it still masks all of it.
- `SECURITY_MODEL.md`: change a sentence only if this makes it false.
- `.changeset/redact-patterns-match-across-a-key.md`, `'logixlysia': patch`: one or two sentences for a user, covering both fixes. It describes a fix to an unreleased change, so word it as what `autoRedact` does, not as a regression that shipped.

**Verify**: `grep -c "as it was logged" apps/docs/content/configuration.mdx` prints at least 1.

### Last step: full checks

`bun run format`, then `bun run lint` and `bun run typecheck` exit 0. `cd packages/logixlysia && bun run build && bun test` passes with 0 fail. `git checkout -- AGENTS.md` if `turbo` touched it. `git status --short` is empty after your commits.

## Git workflow

Three commits, in this order, each passing the tests on its own:

1. `fix(redact): mask a redactPatterns match that includes a key` (steps 1 and 2, with the tests)
2. `fix(redact): end a private key block only on a private key end line` (step 3, with the tests)
3. `docs: say that keys and redactPatterns are matched on the logged text` (step 5, with the changeset)

Each message has a body of two to four lines that says what was wrong and what the code does now. No trailers.

## Test plan

- New cases in `__tests__/utils/redact.test.ts` as listed in steps 1 and 3.
- The whole suite stays green; the table tests in `__tests__/utils/redact-table.test.ts` must not need a change. If one does, that is a STOP condition.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] The reproduction in "Current state" prints `S3 sign failed for [REDACTED]`
- [ ] `bun run lint`, `bun run typecheck` exit 0; `bun test` in `packages/logixlysia` reports 0 fail
- [ ] `git log -p BASE..HEAD | grep -cE "AKIA[A-Z0-9]{16}|BEGIN [A-Z ]*PRIVATE KEY-----|eyJ[A-Za-z0-9_-]+\.eyJ"` prints 0
- [ ] `git diff --name-only BASE..HEAD` lists only in-scope files
- [ ] The step 4 counts are reported

## STOP conditions

Stop and report back (do not improvise) if:

- The drift check fails.
- A test in `redact-table.test.ts` or an existing test in `redact.test.ts` needs a changed expectation.
- The fuzz shows your output revealing something `main` at BASE masks and you cannot remove it within the scope above.
- A shape without caller patterns is more than 10% slower than BASE on Bun 1.3.14 after one attempt to fix it.

## Maintenance notes

- The built-in rules after the caller's patterns still run in sequence on text that holds markers. A redactor that collects every rule's spans on the original text and masks the union would remove the remaining order effects; this plan does that for keys and the caller's patterns only.
