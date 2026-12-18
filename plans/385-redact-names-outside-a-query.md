# Plan 385: `autoRedact` masks `name=value` secrets in a path parameter, a fragment and a form body

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/utils/redact.ts SECURITY_MODEL.md`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P1 · **Effort**: M · **Risk**: MED · **Category**: security · **Depends on**: none
- **Branch**: `improve/p22-385-redact-names-outside-a-query`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

The rule that masks `name=value` for a sensitive name only runs on text that holds a `?`. Three kinds of secret pass through with `autoRedact: true`:

- A session id as a path parameter: a request to `/app/page;jsessionid=<id>` is logged with the id, because the request URL is redacted one path segment at a time and a segment never holds a `?`. `jsessionid` is in the built-in key list, and `SECURITY_MODEL.md` (line 37) says the rule covers names "after `?`, `&` or `;` in any logged string". The code and the model have drifted apart.
- A token in a fragment: `https://app.example/cb#access_token=<token>&token_type=bearer` (the OAuth implicit flow) comes back unchanged.
- A form-encoded body logged as a string: `grant_type=refresh_token&refresh_token=<token>&client_secret=<secret>` comes back unchanged, while the same pairs after a `?` are masked.

## Current state

`packages/logixlysia/src/utils/redact.ts`:

```ts
const QUERY_NAME_REGEX = /[?&;](?<name>[^\s=&;#?"'<>]+)=/gu
...
const QUERY_VALUE_REGEX = /[^\s&;#"<>]*/uy
```

```ts
// Only text with a `?` and an `=` holds a query.
const maskSensitiveQueryValues = (
  text: string,
  keys?: readonly string[]
): string =>
  text.includes('?') && text.includes('=')
    ? replaceSensitiveQueryValues(text, keys)
    : text
```

`replaceSensitiveQueryValues` walks the matches of `QUERY_NAME_REGEX` and masks the value of each sensitive name. The request URL has its own path: search the file for where a URL is split into path segments and each segment goes through `redactText` (near the functions that handle `URLSearchParams`), and for where the fragment (`hash`) is handled.

An earlier pass recorded these as known gaps: "A fragment before any `?` is not masked", and "Text that holds a `?` but no URL can change for sensitive names". The second sentence is the accepted cost of this rule: text that is not a URL can be changed when it holds `name=` for a sensitive name. This plan widens where the rule runs and accepts the same cost there.

Existing tests: `packages/logixlysia/__tests__/utils/redact.test.ts` (search `jsessionid`; that test passes only because a `?x=1` follows the id) and `redact-table.test.ts`. There is a benchmark: `bun run bench` from the repo root.

## Scope

In: `packages/logixlysia/src/utils/redact.ts`, a new test file `packages/logixlysia/__tests__/utils/redact-names-outside-query.test.ts`, `SECURITY_MODEL.md` (make the sentence at line 37 true and exact), `apps/docs/content/configuration.mdx` (the sentence on what `autoRedact` masks in URLs, if one exists), a changeset. Out: the built-in key list, key normalisation, the URL password rule, `logQueryParams`.

## Steps

1. Tests first, all red on the old source:
   - `redact` of a request-URL-shaped string `http://h.example/app/page;jsessionid=1A2B3C4D5E6F` (no query) masks the id; with `?x=1` after it, `x=1` is kept.
   - `https://app.example/cb#access_token=abc123def456&token_type=bearer` masks the token and keeps `token_type=bearer`.
   - `grant_type=refresh_token&refresh_token=rt_abc123&client_secret=cs_abc123` masks both secrets and keeps `grant_type=refresh_token`.
   - One end-to-end test through the plugin (model it on an existing test that reads a logged URL from a memory transport, in `__tests__/plugin` or `__tests__/integration`): a request to `/app/page;jsessionid=…` with `autoRedact: true` logs no part of the id.
   - Must stay unchanged: `a=b`, `x = y; token`, `if (a;b=c)` style text with no sensitive name; `SELECT * FROM t WHERE a=1;`; a plain sentence with `&`; `password` as a word with no `=`.
2. Let the rule run where a name can start: after `?`, `&`, `;` or `#`, and at the very start of the text when the text has the shape of form pairs (it holds `=` and `&`, and no whitespace before the first `=`). Keep a cheap gate first (`text.includes('=')` and one of the separator characters) so ordinary messages skip the scan. Keep the expression linear: no nested quantifiers, and check the timing with a 100 KB string of `;a` repeated (a test with a generous bound, like the existing long-input tests in `redact.test.ts`).
3. Run the rule on each path segment of a request URL and on the fragment.
4. Update `SECURITY_MODEL.md` line 37 and the docs sentence so they say exactly what is now true, in one or two sentences.
5. `cd packages/logixlysia && bun test __tests__/utils __tests__/plugin __tests__/integration` passes. Run `bun run bench` before and after and put the redaction numbers in your report; STOP if the common path slows by more than 5%.

## STOP conditions specific to this plan

- An existing test in `redact.test.ts` or `redact-table.test.ts` fails and the only way to pass is to change its expected value: report the test and both values instead of editing it.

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
