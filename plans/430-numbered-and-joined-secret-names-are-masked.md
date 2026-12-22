# Plan 430: `autoRedact` masks `password2`, `PGPASSWORD` and `accesstoken`

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/utils/redact.ts apps/docs/content/configuration.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: MED (more names are masked) · **Category**: security · **Depends on**: none
- **Branch**: `improve/p24-430-numbered-and-joined-secret-names-are-masked`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

`autoRedact` decides by key name. A name is split into words, and a word must equal `password`, `secret`, `token` and so on. A trailing digit, or two words written as one, makes a different word, so the value is written in clear.

Measured with `isSensitiveKey`: `false` for `password1`, `password2`, `newPassword1`, `secret2`, `apiKey2`, `PGPASSWORD`, `dbpassword`, `accesstoken`, `authtoken`, `refreshtoken`, `idtoken`, `clientsecret`, `secretkey` and `privatekey`. End to end with `preset: 'prod'`, a signup body that fails validation logs `password1` and `password2` in clear, and a request URL logs `?accesstoken=<value>` beside a masked `access_token`. The console, the file and every transport get it.

## Current state

`packages/logixlysia/src/utils/redact.ts` (~line 235 to 290): `SENSITIVE_KEY_PARTS` holds `authorization`, `jwt`, `passphrase`, `passwd`, `password`, `secret` (any part of the name). `SENSITIVE_LAST_KEY_PARTS` holds `signature`, `token` (last part only). `KEY_PART` with `SENSITIVE_KEY_QUALIFIERS` handles `api-key` and its kind.

```ts
  const parts = normalized.split('-')
  const lastPart = parts.at(-1)
  const qualifier = parts.at(-2)
  ...
    parts.some(part => SENSITIVE_KEY_PARTS.has(part)) ||
    (lastPart !== undefined && SENSITIVE_LAST_KEY_PARTS.has(lastPart)) ||
    endsInQualifiedKey
```

`isSensitiveByDefault` calls `isSensitiveName` for the whole name and for the last segment of a key joined by `.`, `[ ]` or `:`. `src/logger/pino-key-mask.ts` uses the same function. Tests: `__tests__/utils/redact.test.ts` has a table of key names.

## Scope

In: `packages/logixlysia/src/utils/redact.ts` (the name rules only), `packages/logixlysia/__tests__/utils/redact.test.ts`, one `store.pino` case in `__tests__/logger/pino-auto-redact.test.ts`, point 1 of the `autoRedact` section in `apps/docs/content/configuration.mdx`, a changeset.

Out: the value patterns, `redactKeys` matching, new credential words, `pino-key-mask.ts`.

## Steps

1. Add every name above to the test table, plus the names that must stay readable: `totalTokens`, `maxTokens`, `inputTokens`, `tokens`, `tokenizer`, `token_count`, `tokenType`, `secretary`, `passwordless`, `monkey`, `keyboard`, `turkey`, `hockey`, `idempotencykey`, `cachekey`, `publickey`, `design`, `sha256`, `cache_key2`, `http2`, `oauth2`, `hasPassword: true` (kept because of its value, not its name).
2. Read a word without its trailing digits when the name has any, and accept a joined word. Prefer a short explicit rule: the last word ends in `password`, `passwd` or `secret`; it ends in `token` behind a known qualifier (`access`, `auth`, `refresh`, `id`, `api`, `csrf`, `xsrf`, `session`, `bearer`); or it is `<qualifier>key` for the qualifiers already listed, plus `secretkey`. Say in the report why each name you add is not an ordinary word. `cvv2` and other names masked today stay masked.
3. The answer for a name is cached in `keyNameCache`, so the cost is per new name. Keep it there.
4. Docs: one sentence in point 1.

## Changeset

Patch. Say which kinds of names are now masked, with two examples.

## STOP conditions specific to this plan

- A name that is masked at the planned commit stops being masked.
- An existing test expects one of the names above to stay readable: report which.

## Maintenance notes

The rule is a list of words, not a heuristic. A request for one more name belongs in the list or in `redactKeys`.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
