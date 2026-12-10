# Plan 223: `autoRedact` masks signatures, session ids and sensitive query values in free text

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8ef9232..HEAD -- packages/logixlysia/src/utils/redact.ts packages/logixlysia/__tests__/utils/redact.test.ts packages/logixlysia/__tests__/utils/redact-table.test.ts apps/docs/content/configuration.mdx apps/docs/content/integrations/desertant.mdx SECURITY_MODEL.md`. If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
- **Depends on**: none (plans 212 and 221 are merged at `8ef9232`; this plan builds on their rule order)
- **Category**: security
- **Planned at**: commit `8ef9232`, 2026-12-10

## Why this matters

A presigned URL is a credential until it expires: anyone holding an S3 `X-Amz-Signature`, a GCS `X-Goog-Signature` or an Azure SAS `sig` can fetch the object. Servlet and PHP session cookies travel as `jsessionid` and `PHPSESSID` query parameters, and plenty of clients write `sessionid` in one word. With `autoRedact` on, none of these names is sensitive today, so a request URL that carries them is logged with the secret in it.

A second gap is wider. A URL inside free text, such as an upstream error message `fetch failed https://bucket.example/o?...&token=...`, or a URL stored under a key that is not sensitive (`{ url: '...?api_key=...' }`), keeps every query value, even `token` and `api_key`, because only request URLs and three URL-valued headers get the query-by-name rule. After this plan the same name rule masks query values wherever `autoRedact` scans a string.

## Current state

All paths below that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/utils/redact.ts` — every redaction rule. The parts this plan touches:

  ```ts
  // src/utils/redact.ts:155-180 (abridged: the list is in this order)
  export const DEFAULT_REDACT_KEYS: readonly string[] = [
    'authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'cookies',
    'x-api-key', 'api-key', 'apikey', 'x-auth-token', 'password', 'passwd',
    'secret', 'client-secret', 'token', 'access-token', 'refresh-token',
    'id-token', 'session', 'session-id', 'private-key', 'credit-card',
    'card-number', 'cvv', 'ssn'
  ]

  // src/utils/redact.ts:182-188
  const CAMEL_CASE_BOUNDARY_REGEX = /(?<before>[a-z0-9])(?<after>[A-Z])/gu
  const normalizeKeyName = (key: string): string =>
    key
      .replaceAll(CAMEL_CASE_BOUNDARY_REGEX, '$<before>-$<after>')
      .replaceAll('_', '-')
      .toLowerCase()

  // src/utils/redact.ts:197 and 206-223
  const SENSITIVE_LAST_KEY_PART = 'token'
  const isSensitiveByDefault = (key: string): boolean => {
    const normalized = normalizeKeyName(key)
    if (DEFAULT_REDACT_KEYS.includes(normalized)) {
      return true
    }
    const parts = normalized.split('-')
    const lastPart = parts.at(-1)
    const qualifier = parts.at(-2)
    const endsInQualifiedKey = /* lastPart 'key' after access|api|private|signing */
    return (
      parts.some(part => SENSITIVE_KEY_PARTS.has(part)) ||
      lastPart === SENSITIVE_LAST_KEY_PART ||
      endsInQualifiedKey
    )
  }
  ```

  `normalizeKeyName` splits only at a camelCase boundary, so `sessionId` becomes `session-id` (listed) but `sessionid`, `JSESSIONID` and `PHPSESSID` stay one word (not listed). `X-Amz-Signature` becomes `x-amz-signature`, whose last part `signature` is not sensitive.

  ```ts
  // src/utils/redact.ts:255-267
  export const buildPinoRedactPaths = (
    extraKeys?: readonly string[]
  ): string[] => {
    const keys = [...DEFAULT_REDACT_KEYS, ...(extraKeys ?? [])]
    return keys.flatMap(key => {
      if (key.includes('-')) {
        return [`["${key}"]`, `*["${key}"]`]
      }
      return [key, `*.${key}`]
    })
  }
  ```

  Every new entry in `DEFAULT_REDACT_KEYS` therefore adds two pino redact paths. That is intended: `store.pino` path redaction then covers the new names too.

- `redactString(text, patterns?)` at `src/utils/redact.ts:638-707` applies the value rules. Its order, which plans 212 and 221 tuned and which must not change:
  1. `maskKeys` (private key blocks and provider keys), only when `textMayHoldKeys`.
  2. The caller's `redactPatterns`: with keys present through `maskKeysAndPatterns` (each pattern matched on the logged text and on the masked text, union masked), otherwise a plain `replaceAll` loop.
  3. The early return at line 668: `if (result === text ? !textMayHoldSecret : !mayHoldSecret(result)) return result`. `mayHoldSecret` (line 403) is true only for text longer than 256 characters or text with `:`, `@`, `.`, whitespace or a 13-digit run.
  4. URL password, email, IPv4, IPv6, card, JWT, `Bearer`/`Basic`, each behind a cheap `includes` gate with a comment naming what every match contains.

  There is no rule for query strings. `redactString` has no access to `redactKeys` (the `RedactRules.keys` list); every caller passes only `rules?.patterns`. The callers, all in this file: lines 719, 734, 750, 781, 784, 828, 855, 916, 990, 1008, 1152, 1254.

- The query-by-name rule that exists, for a relative URL in a `referer`/`location`/`content-location` header:

  ```ts
  // src/utils/redact.ts:879-905
  const redactRelativeUrl = (value: string, rules?: RedactRules): string => {
    // ... finds `?` before any `#`, then for each `&`-separated pair:
    const key = pair.slice(0, equals)
    return isSensitiveKey(decodeOrRaw(key.replaceAll('+', ' ')), rules?.keys)
      ? `${key}=${URL_SAFE_REDACT}`
      : pair
    // ... then redactUrlAuthoritySegment(rebuilt, rules)
  }
  ```

  `decodeOrRaw` is defined at line 740, after `redactString`. `URL_SAFE_REDACT` is `'redacted'`; `redactUrlAuthoritySegment` (line 715) runs `redactString` and turns every `[REDACTED]` into `redacted`.

- Reproduction at `8ef9232` (Bun 1.4.5; the request probe is from the audit, the other two re-run while planning):

  ```ts
  import {
    isSensitiveKey,
    redact,
    redactRequest,
    redactString
  } from './src/utils/redact'
  isSensitiveKey('X-Amz-Signature') // false; also 'sig', 'signature', 'sessionid', 'JSESSIONID', 'PHPSESSID', 'X-Goog-Signature'
  isSensitiveKey('sessionId') // true
  redactRequest(
    new Request(
      'https://api.example/download?X-Amz-Signature=abcdef0123456789&sig=S1&signature=S2&sessionid=S3&token=T'
    )
  ).url
  // 'https://api.example/download?X-Amz-Signature=abcdef0123456789&sig=S1&signature=S2&sessionid=S3&token=redacted'
  redactString(
    'fetch failed https://bucket.example/o?X-Amz-Signature=00ff&token=zzzzzzzzzz'
  )
  // unchanged: the token is printed
  redact({ url: 'https://x.example/cb?api_key=PLAINVALUE123&sig=SIGVALUE' })
  // unchanged
  ```

- A prototype of the free-text rule, measured while planning on Bun 1.4.5 (`String.prototype.replaceAll` with the regex below, gated on `includes('?') && includes('=')`): linear on every adversarial shape tried, 1 MiB of `&token=<20 chars>` pairs in 23 ms, 1 MiB of `?a?a?a…` in 7 ms, 1 MiB with no `=` in under 0.1 ms. It masked `token` in the fetch-failed text, `api_key` inside a JSON-quoted URL without eating the closing quote, `/cb?token=…#frag` up to the `#`, and left `what? x=1` alone.

- Tests: `__tests__/utils/redact.test.ts` (unit, `describe('redactString')`, `describe('redactRequest')` with the relative-URL cases near line 1220, `describe('buildPinoRedactPaths')` near line 1078) and `__tests__/utils/redact-table.test.ts` (whole-output tables for strings, records and requests). Model new cases on both.

- Docs that list what `autoRedact` masks:
  - `apps/docs/content/configuration.mdx:87` (point 1, key names: "`authorization`, `cookie`, `x-api-key`, `password`, `secret`, `token`, `session`, and more"), `:89` (point 2, value patterns), `:95` ("The query of a URL in a `referer`, `location` or `content-location` header is checked by key like a request URL…"), `:115` (`redactKeys`: "Keys containing the whole word `password`, `passwd`, or `secret`, or ending in `token`, are always sensitive…").
  - `SECURITY_MODEL.md:37` ("`autoRedact` masks sensitive keys.") and `:39` (value patterns).
  - `apps/docs/content/integrations/desertant.mdx:6` (one-sentence list of what the pattern pass masks).

Repo conventions that apply here:

- The CI runtime is Bun 1.3.14 (`packageManager` in the root `package.json`); the local default `bun` may be newer (1.4.5 where this plan was written). Regex speed differs between them. Look for a 1.3.14 binary (`ls ~/.bun/versions 2>/dev/null; mise ls bun 2>/dev/null; which -a bun`) and run step 5 on it too; if there is none, say so in your report.
- Tests use `bun:test`. A test asserts what a user can observe (the redacted string, URL or record), not internal calls. Write each new test before the fix and watch it fail.
- Lint is Ultracite (oxlint + oxfmt): no nested ternaries, `for...of` over `.forEach`, no `any`, regex literals at the top level of the module, named capture groups (`prefer-named-capture-group`), upper-case hex in escapes. Never add a lint suppression comment and never edit the lint config. `bun run format` fixes layout.
- Comments are rare. A comment says only a reason the code cannot show. Never write an issue number, a plan number or the story of the change in a comment. Each value rule in `redactString` has a one-line comment naming what every match contains (`// Every match contains \`eyJ\`.`); give the new rule one in that style.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` belong to the Elysia package, not to this repository. Do not follow them. `turbo` may append a block to the root `AGENTS.md`; never commit that (`git checkout -- AGENTS.md`).
- No file, test name, changeset or commit message may name another logging library.
- A change under `packages/logixlysia/src/` needs a changeset (`bun run lint` fails without one).
- **Secrets in tests.** A secret scanner reads every commit of the pull request and flagged a test literal in the last pass. Never write a value that looks like a real credential as one literal: no AWS access key id, no 40-character secret, no three-part JWT, no PEM header, no long hex signature. Build them at run time (`'ab'.repeat(32)`, `['AK', 'IA', …].join('')`), as `__tests__/utils/redact.test.ts` already does with `pemLine`. Before every commit run `git diff --cached | grep -cE "AKIA[A-Z0-9]{16}|BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]+\.eyJ|[0-9a-f]{40,}"`; it must print `0`. Never paste a real secret anywhere.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules` and no `dist/`: install and build first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build | `cd packages/logixlysia && bun run build` | exit 0 |
| One test file | `cd packages/logixlysia && bun test <file>` | all pass |
| Package tests | `cd packages/logixlysia && bun run build && bun test` | 0 fail (1896 pass at `8ef9232` on Bun 1.4.5, plus yours) |
| Auto-format | `bun run format` | exit 0 |
| Final gate | `bun run check` | exit 0 (lint, changeset check, typecheck, all tests) |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/utils/redact.ts`
- `packages/logixlysia/__tests__/utils/redact.test.ts`
- `packages/logixlysia/__tests__/utils/redact-table.test.ts` (new rows only; no existing row may change)
- `.changeset/auto-redact-masks-signatures-and-query-values.md` (create)
- `apps/docs/content/configuration.mdx` (lines 87, 89, 95 and 115 only)
- `SECURITY_MODEL.md` (lines 37 and 39 only)
- `apps/docs/content/integrations/desertant.mdx` (line 6 only)

**Out of scope** (do NOT touch, even though they look related):

- The order of the existing rules in `redactString`, `maskKeys`, `maskKeysAndPatterns`, the provider key rules and the private key block scan.
- `MAY_HOLD_SECRET_REGEX`, `mayHoldKey` and the 256-character threshold. The new rule has its own gate.
- `src/logger/pino-key-mask.ts` (it calls `isSensitiveKey`, so it picks up the new names by itself).
- Other names that were considered and left out on purpose: `sid` and `connect.sid` (many vendors use `sid` for a public account or resource id), `X-Amz-Credential` (an access key id and scope, not the secret), `code` (`error.code` is everywhere), `X-Hub-Signature-256` (its last part is `256`; a webhook HMAC cannot be replayed against anything else).
- A query string without a leading `?` in free text (`a=1&token=x` alone). Only `[?&;]name=value` runs after a `?` somewhere in the text are in scope.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, `apps/docs/content/comparison.mdx` and the migration page.

## Git workflow

- Work on the branch your worktree already has, at the base commit your dispatcher names. Do not rename it and do not run `git fetch`, `git pull` or `git push`. The dispatcher pushes it as `fix/auto-redact-signatures-and-query-values`.
- Atomic Conventional Commits, in the order of the steps: write each test first and watch it fail, then commit it together with the fix that makes it pass, so every commit passes on its own; the docs and changeset go in a last commit. Subject `type(scope): imperative summary`, lower case after the colon; a body of two to four plain lines saying what was wrong and what the code does now. Example from this repo: `fix(redact): mask a redactPatterns match that includes a key`.
- No AI attribution of any kind: no `Co-Authored-By`, no `Signed-off-by`, no "Generated with", and no mention of AI, agents, assistants, plans or plan numbers in any commit, file, comment or changeset.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Never force push, never amend or rebase a commit that someone else may have fetched.
- Do NOT open a pull request. Your dispatcher does.

## Steps

### Step 1: Signature and session names are sensitive keys

Tests first, in `__tests__/utils/redact.test.ts`, a new `describe('isSensitiveKey: signatures and session ids')`:

1. `test.each` over `signature`, `sig`, `Signature`, `X-Amz-Signature`, `x-amz-signature`, `X-Goog-Signature`, `webhookSignature`, `webhook_signature`, `sessionid`, `SESSIONID`, `jsessionid`, `JSESSIONID`, `PHPSESSID`, `phpsessid`: `isSensitiveKey(name)` is `true`.
2. `test.each` over names that must stay non-sensitive: `sid`, `signed`, `signatureVersion`, `signature-method`, `X-Amz-Credential`, `X-Amz-SignedHeaders`, `designation`, `sigma`, `session_count`: `isSensitiveKey(name)` is `false`.
3. The request reproduction from "Current state": `redactRequest(new Request(url)).url` equals the same URL with `X-Amz-Signature`, `sig`, `signature`, `sessionid` and `token` all `=redacted`, and the order of the pairs kept. Build the signature value at run time (`'ab'.repeat(32)`).
4. In `describe('buildPinoRedactPaths')`: the paths contain `sig`, `*.sig`, `sessionid`, `jsessionid`, `phpsessid` and `signature`.

**Verify**: `cd packages/logixlysia && bun test __tests__/utils/redact.test.ts` fails on cases 1, 3 and 4 and passes 2.

Then in `src/utils/redact.ts`:

- Add `'signature'`, `'sig'`, `'sessionid'`, `'jsessionid'` and `'phpsessid'` to `DEFAULT_REDACT_KEYS`, each next to its relatives (`signature` and `sig` after `secret`-family entries; the three session names after `'session-id'`). All five are bare identifiers, so `buildPinoRedactPaths` emits `name` and `*.name` for each.
- Replace `SENSITIVE_LAST_KEY_PART = 'token'` with a `ReadonlySet` of last parts, `'token'` and `'signature'`, and test `lastPart` against it. This is what masks `x-amz-signature`, `x-goog-signature` and `webhook-signature` under any prefix, the way `token` already works.

**Verify**: the same command passes. `bun test __tests__/utils __tests__/logger` passes with no changed expectation.

Commit: `fix(redact): treat signatures and session ids as sensitive keys`.

### Step 2: `redactString` can see `redactKeys`

A query name in free text must follow `redactKeys` like a request URL does (the docs at `configuration.mdx:113` say "The same key-name matching also applies to query-string parameter names").

- Change the signature to `redactString(text: string, patterns?: readonly RegExp[], keys?: readonly string[])`.
- At every call site listed in "Current state" that has a `rules` in scope, pass `rules?.keys` as the third argument. `redactString` is not exported from any package entry (`__tests__/api/__snapshots__/surface.test.ts.snap` does not list it), so this is an internal change.
- Move `decodeOrRaw` (line 740) above `redactString` so the next step can use it without a use-before-define.
- Add one helper next to it and use it in `redactRelativeUrl` in place of the inline expression:

  ```ts
  const isSensitiveQueryName = (
    name: string,
    keys?: readonly string[]
  ): boolean => isSensitiveKey(decodeOrRaw(name.replaceAll('+', ' ')), keys)
  ```

No behaviour changes in this step.

**Verify**: `cd packages/logixlysia && bun test __tests__/utils` passes unchanged; `bun run typecheck` (root) exits 0.

Fold this into the commit of step 3; it has no test of its own.

### Step 3: Mask sensitive query values anywhere in a string

Tests first. In `__tests__/utils/redact.test.ts`, a new `describe('redactString: query values by name')`, each asserting the whole output string:

1. `redactString(\`fetch failed https://bucket.example/o?X-Amz-Signature=${sig}&token=zzzzzzzzzz rest\`)`gives`fetch failed https://bucket.example/o?X-Amz-Signature=[REDACTED]&token=[REDACTED] rest` (`sig` built at run time).
2. A short path with no `:`, `.`, `@` or space, which today returns at the early exit: `redactString('/cb?token=abc')` gives `/cb?token=[REDACTED]`.
3. A JSON-quoted URL: `redactString('{"url":"https://x.example/cb?api_key=PLAIN&page=2"}')` gives `{"url":"https://x.example/cb?api_key=[REDACTED]&page=2"}` (the closing quote and brace stay).
4. A fragment and `;` separators: `/cb?token=abc#done` gives `/cb?token=[REDACTED]#done`; `/a;jsessionid=XYZ?x=1` gives `/a;jsessionid=[REDACTED]` (a `?` is legal inside a query value, so the value runs to the next separator and the rest is masked with it; over-masking is the safe side).
5. Encoded names: `/cb?to%6Ben=abc` gives `/cb?to%6Ben=[REDACTED]`; `/cb?api%5Fkey=abc` (decodes to `api_key`) gives `/cb?api%5Fkey=[REDACTED]`.
6. `redactKeys` reach free text: `redactString('/cb?customerRef=abc', undefined, ['customer-ref'])` gives `/cb?customerRef=[REDACTED]`.
7. Left alone, output identical to input: `what? x=1`, `/cb?page=2&sort=asc`, `a ? b = c`, `?token=` (empty value), text with `=` and no `?`, and `token=abc` with no `?`.
8. A value that is already a marker stays one marker: `redactString('see /cb?token=' + key)` where `key` is a GitHub-shaped token built at run time gives `see /cb?token=[REDACTED]`, and the output contains `[REDACTED]` exactly once.
9. A caller pattern that spans the name and value still applies: `redactString('/cb?token=cust_ab12', [/token=cust_[a-z0-9]+/gu])` output does not contain `cust_ab12`.
10. Through the record walk: `redact({ url: 'https://x.example/cb?api_key=PLAINVALUE123&sig=SIGVALUE' })` gives `{ url: 'https://x.example/cb?api_key=[REDACTED]&sig=[REDACTED]' }`; and through an error: `redact(new Error('GET /o?token=abc failed')).message` is `GET /o?token=[REDACTED] failed`.

In `__tests__/utils/redact-table.test.ts` add three rows to `STRINGS` (cases 1, 2 and the `what? x=1` keep) and leave every existing row as it is.

**Verify**: the new tests fail before the change (cases 1 to 6, 8 to 10; case 7 passes).

The change, in `redactString`:

- A top-level regex beside the other patterns:

  ```ts
  const QUERY_PAIR_REGEX =
    /(?<lead>[?&;])(?<name>[^\s=&;#?"'<>]+)=(?<value>[^\s&;#"'<>]*)/gu
  ```

  It starts only at `?`, `&` or `;`, and each class stops at the next separator, so each character is scanned a bounded number of times (the prototype above was linear). The value class leaves out quotes and angle brackets, which a URL never holds unescaped, so a URL inside JSON or HTML keeps its closing quote.

- After the caller-pattern block (line 666) and **before** the early return at line 668, add:

  ```ts
  // Every match contains `?` or follows one, and contains `=`.
  if (result.includes('?') && result.includes('=')) {
    result = maskSensitiveQueryValues(result, keys)
  }
  ```

  where `maskSensitiveQueryValues` replaces each match whose `value` is non-empty and whose `name` passes `isSensitiveQueryName(name, keys)` with `${lead}${name}=[REDACTED]`, and leaves every other match as it was. It must run after the key and caller-pattern steps so those keep matching on the text as logged (plans 212 and 221 depend on that order), and before the early return so a short path such as `/cb?token=abc` is reached.

- `[REDACTED]` holds none of `?&;=`, so a match never starts inside a marker; a value that is or contains a marker becomes one marker. Do not add any other marker handling.
- Text without a `?` pays two `includes` calls and nothing else. Do not touch `mayHoldSecret`.

Inside a URL the rule sees text where `redactRelativeUrl` already wrote `redacted`; it turns that into `[REDACTED]` and `redactUrlAuthoritySegment` turns it back, so header output does not change. The existing referer and location tests near `redact.test.ts:1210-1240` must pass unchanged; if one does not, that is a STOP condition.

**Verify**: `cd packages/logixlysia && bun test __tests__/utils` passes, including every new case; `bun test` (whole package) reports 0 fail.

Commit (steps 2 and 3): `fix(redact): mask sensitive query values in any redacted string`.

### Step 4: Differential fuzz against `8ef9232`

In a directory outside the repository (for example `$TMPDIR/p223/`), copy `src/utils/redact.ts` as it is at `8ef9232` (`git show 8ef9232:packages/logixlysia/src/utils/redact.ts > base-redact.ts`) and import your worktree's copy beside it. Build at least 300,000 strings from random parts: prose words; URLs with schemes, hosts, paths, `?`, `&`, `;`, `#`; query names drawn from a list of sensitive names (old and new, in camelCase, snake_case, upper case, percent-encoded, with `+`) and harmless names; values that are plain words, emails, digit runs, provider-key shapes and private key headers built at run time; quotes, braces, spaces and `[REDACTED]` itself. Give a third of them one of three caller-pattern sets (none, `/cust_[a-z0-9]+/gu`, `/token=\S+/gu`). Insert into each string one or more "secret atoms": unique random strings of 12 letters and digits, recorded with the place they were inserted.

Report these counts, from your worktree versus base:

- strings where an atom that base hid is visible in your output: target 0.
- strings with no `?` where your output differs from base at all: target 0.
- atoms placed as the value of a sensitive query name after a `?` and still visible in your output: target 0. List up to five examples of any that remain and say why.
- outputs where `[REDACT` appears anywhere other than as the start of a whole `[REDACTED]`: target 0.

**Verify**: the four counts are in your report.

### Step 5: Timing

With a script beside the fuzz, time `redactString` on 64 KiB, 256 KiB and 1 MiB of each shape, worktree versus base, five runs each, median reported:

- prose with no `?` (the common log message);
- `&token=<20 chars>` repeated;
- `?a` repeated, then one `=` at the end;
- `&` plus 30 letters repeated, then `?x=1`;
- `?` followed by `=` repeated;
- a 200-character request-log message with one URL and three harmless query pairs.

Each shape must grow roughly linearly (1 MiB no more than about 20 times the 64 KiB time). The no-`?` shape must be within run-to-run noise of base; state the spread you saw. Run on Bun 1.3.14 too if you found it.

**Verify**: the timing table, with run count and spread, is in your report.

### Step 6: Docs and changeset

- `apps/docs/content/configuration.mdx:87`: add `signature`, `sig` and the session cookie names (`sessionid`, `jsessionid`, `phpsessid`) to the example list, keeping "and more".
- `configuration.mdx:115`: say that keys ending in `token` or `signature` are always sensitive, with `X-Amz-Signature` as an example.
- `configuration.mdx:89` (value patterns): add that a query value is masked by its name wherever a URL appears in a string, using the same names as point 1 and `redactKeys`, for example a URL quoted in an error message.
- `configuration.mdx:95`: keep the header sentence, and add that the same check now applies to a query string in any logged string.
- `SECURITY_MODEL.md:37`: name signatures and session ids among the sensitive keys and say the key check also covers query parameters inside logged strings. `:39`: no change unless it becomes false.
- `apps/docs/content/integrations/desertant.mdx:6`: add "sensitive query values in URLs" to the list of what the pattern pass masks.
- `.changeset/auto-redact-masks-signatures-and-query-values.md`:

  ```md
  ---
  'logixlysia': patch
  ---

  With `autoRedact` on, keys named `signature` or ending in `signature` (such as `X-Amz-Signature` and `X-Goog-Signature`), `sig`, and the session cookie names `sessionid`, `jsessionid` and `phpsessid` are now masked, so a presigned or SAS URL no longer reaches the log with its signature. A query value is now masked by its name wherever a URL appears in a logged string, for example an upstream error message that quotes the URL it fetched, with the same names and `redactKeys` as the request URL.
  ```

**Verify**: `cd apps/docs && bun run typecheck` exits 0; `grep -c "signature" apps/docs/content/configuration.mdx` prints at least 2.

Commit: `docs: list the signature and session keys and the query rule autoRedact applies`.

### Last step: full gate

`bun run format`, then `bun run check` exits 0. `git checkout -- AGENTS.md` if `turbo` touched it. `git status --short` is empty.

## Test plan

- New unit cases in `__tests__/utils/redact.test.ts` as listed in steps 1 and 3; three new rows in `__tests__/utils/redact-table.test.ts`.
- No existing expectation in either file, nor in `__tests__/plugin/redacted-request-consumers.test.ts`, `__tests__/testing/memory-transport.test.ts` or `__tests__/logger/pino-auto-redact.test.ts`, may change.
- The fuzz and timing of steps 4 and 5 are reported, not committed.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun run check` exits 0
- [ ] The three reproductions in "Current state" now mask every listed value
- [ ] `git diff 8ef9232..HEAD | grep -cE "AKIA[A-Z0-9]{16}|BEGIN [A-Z ]*PRIVATE KEY-----|eyJ[A-Za-z0-9_-]+\.eyJ|[0-9a-f]{40,}"` prints 0
- [ ] `git diff --name-only 8ef9232..HEAD` lists only in-scope files
- [ ] `git log --format=%B 8ef9232..HEAD | grep -ciE "co-authored|generated with|claude|\bai\b|plan [0-9]"` prints 0
- [ ] The step 4 counts and step 5 table are in your report

## STOP conditions

Stop and report back (do not improvise) if:

- The drift check fails, or the excerpts above do not match the code.
- An existing test in `redact.test.ts`, `redact-table.test.ts` or any test outside `__tests__/utils` needs a changed expectation.
- The fuzz shows an atom that base hid and your output shows, and you cannot remove it without touching the out-of-scope rule order.
- A shape in step 5 grows faster than linearly, or the no-`?` shape is slower than base beyond the noise you measured, after one attempt to fix it.
- A new sensitive name masks a field the plugin itself writes on every record (check `__tests__/plugin` and `__tests__/logger` output); report the field.
- Lint asks for a suppression comment to accept the regex.

## Maintenance notes

- A future key-name rule now applies in three places at once: object keys, request query names and query names inside free text. Check `isSensitiveQueryName` when changing `isSensitiveKey`.
- The free-text rule runs on every string with a `?` and an `=`. If profiling ever shows it on a hot path, the gate is the place to tighten, not the regex.
- Left out on purpose and worth a later look: `sid`, OAuth `code` in a callback URL, and webhook signature headers with a numeric suffix.
