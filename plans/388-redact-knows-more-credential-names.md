# Plan 388: `autoRedact` masks `passphrase`, `pwd`, `credentials`, `cvc` and four more kinds of key

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/utils/redact.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: security · **Depends on**: none
- **Branch**: `improve/p22-388-redact-knows-more-credential-names`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

With `autoRedact` on, a value under any of these names is written in clear text today: `passphrase`, `pwd`, `credentials`, `cvc`, `cvv2`, `encryption_key`, `master_key`, and the credential headers `X-Auth-Key` (Cloudflare), `x-functions-key` (Azure Functions) and `Ocp-Apim-Subscription-Key` (Azure API Management). Each is a well-known name for a secret. An app that logs a headers object or a config object leaks it.

## Current state

`packages/logixlysia/src/utils/redact.ts`: `DEFAULT_REDACT_KEYS` (whole names, compared after normalising `_` and camelCase to `-`), then:

```ts
const SENSITIVE_KEY_PARTS: ReadonlySet<string> = new Set([
  'authorization',
  'jwt',
  'passwd',
  'password',
  'secret'
])
const SENSITIVE_LAST_KEY_PARTS: ReadonlySet<string> = new Set([
  'signature',
  'token'
])
const KEY_PART = 'key'
const SENSITIVE_KEY_QUALIFIERS: ReadonlySet<string> = new Set([
  'access',
  'api',
  'private',
  'signing'
])
```

A name is sensitive when it is in the list, when any part is in `SENSITIVE_KEY_PARTS`, when its last part is in `SENSITIVE_LAST_KEY_PARTS`, or when it ends in `<qualifier>-key`.

Decisions already made by the maintainer, which this plan must respect: `auth` and `otp` as stand-alone names were considered and rejected (too many ordinary fields), and `pass` and `card` alone are too broad. So this plan adds only the names below.

`DEFAULT_REDACT_KEYS` is exported and documented: search `apps/docs/content` and `skills/` for a list of the built-in names and keep any such list in step.

## Scope

In: `packages/logixlysia/src/utils/redact.ts`, a new test file `packages/logixlysia/__tests__/utils/redact-credential-names.test.ts`, the docs or skill pages that list the built-in names, a changeset. Out: how keys are split into parts, value patterns, `pino-key-mask.ts` unless it keeps its own copy of the list (if it does, report it and leave it).

## Steps

1. Test first (red on the old source): each of these keys is masked, in snake_case, camelCase and header form where it applies: `passphrase`, `pwd`, `credentials`, `cvc`, `cvv2`, `encryption_key`, `encryptionKey`, `master_key`, `X-Auth-Key`, `x-functions-key`, `Ocp-Apim-Subscription-Key`. Not masked: `pass`, `card`, `auth`, `otp`, `keyboard`, `primary_key`, `sort_key`, `partition_key`, `cache_key`, `idempotency_key`, `master`, `subscription`, `functions`.
2. Add `passphrase`, `pwd`, `credentials`, `cvc` and `cvv2` to `DEFAULT_REDACT_KEYS`; add `passphrase` to `SENSITIVE_KEY_PARTS` (so `ssh_passphrase` is caught); add `auth`, `encryption`, `functions`, `master` and `subscription` to `SENSITIVE_KEY_QUALIFIERS` (they count only directly before `key`).
3. Update the documented list of names.
4. `cd packages/logixlysia && bun test __tests__/utils` passes; if a test pins the exact contents or length of `DEFAULT_REDACT_KEYS`, update it and say so.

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
