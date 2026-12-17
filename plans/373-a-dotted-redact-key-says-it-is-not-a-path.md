# Plan 373: A redactKeys entry written as a path says it does not work as one

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat e0fb5114..HEAD -- packages/logixlysia/src/config/resolve-options.ts apps/docs/content/configuration.mdx skills/logixlysia/SKILL.md`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security / dx
- **Planned at**: commit `e0fb5114`, 2026-12-17

## Why this matters

`redactKeys` holds key names. An entry such as `'context.userId'` looks like a pino redact path, is accepted, prints nothing, and masks nothing in the plugin's own output: the audit logged `"userId":"u-123"` in clear through a transport with that entry set. It does mask `store.pino`, which makes the mistake harder to see. Plan 292 made the other entries that cannot work say so.

## Current state

`packages/logixlysia/src/config/resolve-options.ts`, `validateRedactKeys` (around line 432) throws on an entry that is not a string or is empty, then warns once when `autoRedact` is off:

```ts
console.warn('logixlysia: redactKeys has no effect without autoRedact: true')
```

A key can hold a dot (a flattened `user.email`), and such an entry works, so a dot alone is not a mistake. A record's own top-level objects are `context`, `request` and `error`, so an entry that starts with one of those and a dot is a path.

The docs are the `redactKeys` section of `apps/docs/content/configuration.mdx` (around line 115) and the one-line comment at `skills/logixlysia/SKILL.md:131`.

## Scope

**In scope**: that function, its tests (grep `redactKeys has no effect` under `__tests__`), the docs section, a changeset. **Out of scope**: matching paths in the redaction walk, throwing.

## Steps

1. Test first: `redactKeys: ['context.userId']` with `autoRedact: true` warns once and names the entry and the key to use instead; `['user.email']` and `['userId']` do not warn.
2. Add the warning after the loop: `logixlysia: redactKeys[0] "context.userId" is a key name, not a path; use "userId"`. With `autoRedact` off only the existing warning prints.
3. In the docs, say that an entry is one key name matched at any depth, that a path is not followed, and show `'userId'` against `'context.userId'`. Mention the warning.

## Done criteria

- [ ] The new test fails on `origin/main`'s source and passes on the branch
- [ ] `bun run check` exits 0 from the repository root
- [ ] `git status --short` and `git diff --stat origin/main` list no file outside the scope

## STOP conditions

- An existing test or documented example uses an entry that starts with `context.`, `request.` or `error.`.
- A verification fails twice after a reasonable fix.

## Maintenance notes

If paths are ever supported, replace the warning; do not keep both.

## Git workflow

- Branch `improve/p21b-373-a-dotted-redact-key-says-it-is-not-a-path` from `origin/main`. Conventional Commits subjects such as `fix(output): handle empty log paths`, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
- A change to `packages/logixlysia/src` needs `.changeset/<slug>.md` with the front matter line `'logixlysia': patch` and one or two plain sentences for the changelog.
