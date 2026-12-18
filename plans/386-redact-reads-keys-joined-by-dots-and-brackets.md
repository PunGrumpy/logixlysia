# Plan 386: `autoRedact` sees a sensitive word in a key joined by `.`, `[ ]`, `:` or a space

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/utils/redact.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: security · **Depends on**: none
- **Branch**: `improve/p22-386-redact-reads-keys-joined-by-dots-and-brackets`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

The built-in key rule splits a key into parts on `-`, after turning `_` and camelCase boundaries into `-`. A key joined another way is one opaque part, so `user_password` and `userPassword` are masked while `user.password`, `user[password]`, `db.password`, `http.request.header.authorization`, `auth.token` and `x.api_key` are written in clear text. Such keys are common: bracket names come from HTML forms and query strings (`?user%5Bpassword%5D=…`), and dotted names from flattened, OpenTelemetry-style attributes. The docs say "Keys containing an `authorization` … part are also always masked".

## Current state

`packages/logixlysia/src/utils/redact.ts`:

```ts
const normalizeKeyName = (key: string): string =>
  key
    .replaceAll(CAMEL_CASE_BOUNDARY_REGEX, '$<before>-$<after>')
    .replaceAll('_', '-')
    .toLowerCase()
```

```ts
const isSensitiveByDefault = (key: string): boolean => {
  const normalized = normalizeKeyName(key)
  if (DEFAULT_REDACT_KEYS.includes(normalized)) {
    return true
  }
  const parts = normalized.split('-')
  const lastPart = parts.at(-1)
  const qualifier = parts.at(-2)
  ...
```

`normalizeKeyName` is also used by `normalizeExtraKeys` for the user's `redactKeys`. A `redactKeys` entry is compared as a whole name, and a dotted entry such as `'context.userId'` deliberately matches only a key spelled exactly that way (a startup warning tells the user it is not a path). That must not change: do not alter `normalizeKeyName` itself.

The same check serves query names (`isSensitiveQueryName`) and `URLSearchParams`, so the fix reaches those too.

## Scope

In: `packages/logixlysia/src/utils/redact.ts`, a new test file `packages/logixlysia/__tests__/utils/redact-joined-keys.test.ts`, `apps/docs/content/configuration.mdx` (the sentence about key parts), a changeset. Out: `normalizeKeyName`, `normalizeExtraKeys`, the key lists, `packages/logixlysia/src/logger/pino-key-mask.ts`.

## Steps

1. Test first (red on the old source): each of `user.password`, `user[password]`, `user[credentials][secret]`, `db.password`, `http.request.header.authorization`, `auth.token`, `x.api_key`, `aws:secret`, `client secret` is masked by `redact({ [key]: 'v' })`. A query string `?user%5Bpassword%5D=hunter2` is masked by `redact` of the URL string. Not masked: `password.length` is masked (it has the part `password`; accept and assert it), but `tokenizer.version`, `keyboard.layout`, `monkey.name` and `user.name` are not.
2. Assert the `redactKeys` behaviour is unchanged: `redact({ context: { userId: 1 } }, { keys: ['context.userId'] })` leaves `userId` alone, and `redact({ 'context.userId': 1 }, { keys: ['context.userId'] })` masks it.
3. In `isSensitiveByDefault` only, split the normalized name into parts on `-`, `.`, `[`, `]`, `:` and whitespace, dropping empty parts. Keep the result cache (`sensitiveByDefault`) working as it does.
4. Update the docs sentence to name the separators.
5. `cd packages/logixlysia && bun test __tests__/utils` passes.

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
