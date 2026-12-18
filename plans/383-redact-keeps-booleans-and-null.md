# Plan 383: `autoRedact` keeps a boolean or `null` under a sensitive key

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/utils/redact.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22-383-redact-keeps-booleans-and-null`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

The redactor replaces every value under a sensitive key name with `"[REDACTED]"`, whatever its type. A boolean or `null` cannot hold a secret, yet `{ hasPassword: true, passwordSet: false, mfaToken: null, tokenRevoked: true }` comes out with all four fields as the string `"[REDACTED]"`. The flags are useful when debugging, and turning a boolean into a string breaks a boolean column or facet in Datadog, ClickHouse and similar backends.

## Current state

`packages/logixlysia/src/utils/redact.ts`, object `walker`. Three places decide by key name alone:

```ts
// walker.error, per own property
const redactedValue = isSensitiveKey(key, rules?.keys)
  ? REDACTED_TEXT
  : walker.value(current, inProgress, rules)
```

```ts
// walker.map
const sensitive = typeof key === 'string' && isSensitiveKey(key, rules?.keys)
result.set(
  key,
  sensitive ? REDACTED_TEXT : walker.value(entry, inProgress, rules)
)
```

```ts
// walker.record
const sensitive = isSensitiveKey(key, rules?.keys)
let redacted: unknown = REDACTED_TEXT
if (unreadable) {
  redacted = UNSERIALIZABLE_TEXT
} else if (!sensitive) {
  redacted = walker.value(original, inProgress, rules)
}
```

`walker.record` copies the record lazily: it builds `entries` only once a value differs from the original (`sensitive || unreadable || redacted !== original`). A kept boolean must not force a copy. `isSensitiveKey(key, extraKeys)` is true for a built-in name or for a name the user listed in `redactKeys` (`rules.keys`). Other places also use key names (query strings, `URLSearchParams`, headers); their values are always strings, so leave them.

The table test is `packages/logixlysia/__tests__/utils/redact-table.test.ts`; the docs sentence on key matching is in `apps/docs/content/configuration.mdx` (search for "always masked").

## Scope

In: `packages/logixlysia/src/utils/redact.ts`, a new test file `packages/logixlysia/__tests__/utils/redact-non-secret-values.test.ts`, `apps/docs/content/configuration.mdx` (one sentence), `SECURITY_MODEL.md` if it states that every value under a sensitive key is masked (read it and fix only a sentence this change makes false), a changeset. Out: key matching rules, value patterns, `pino-key-mask.ts`.

## Steps

1. Test first: for a plain record, an `Error` with own properties and a `Map`, a `true`, `false` or `null` under `hasPassword`, `passwordSet`, `mfaToken`, `secret` comes back unchanged and with its type; `undefined` stays `undefined`. A string, a number, an object and an array under the same keys are still `"[REDACTED]"` (a number can be a PIN or a card number, so numbers stay masked). `redact(x) === x` (same reference) for a record whose only sensitive keys hold booleans. Red on the old source.
2. A key the user listed in `redactKeys` keeps today's behaviour: `redact({ isAdmin: true }, { keys: ['isAdmin'] })` still gives `"[REDACTED]"`. They asked for that field by name. Test it. You need to tell a built-in match from a user match; add a small helper next to `isSensitiveKey` rather than changing its signature for its other callers.
3. Implement in the three places with one shared helper (for example `holdsNoSecret(value)`: boolean, `null` or `undefined`).
4. Add the sentence to `configuration.mdx`: a boolean or `null` under a built-in sensitive name is kept, a name listed in `redactKeys` is always masked.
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
