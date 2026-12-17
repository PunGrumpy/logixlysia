# Plan 356: A dotted `redactKeys` entry warns that it does not mask the plugin's lines

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- packages/logixlysia/src/config/resolve-options.ts apps/docs/content/configuration.mdx`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p21-356-a-dotted-redact-key-says-what-it-does`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

`redactKeys: ['user.nickname']` looks like a path, and pino treats it as one, so `store.pino` masks it. The plugin's own lines, files and transports compare one key name at a time, so there the field is printed in clear. Reproduced: `log.mergeContext({ user: { nickname: 'SECRET' } })` writes `SECRET` to the console and to the transport, with no hint. Someone who reads pino's documentation believes the field is hidden.

## Current state

`packages/logixlysia/src/config/resolve-options.ts:~432` `validateRedactKeys` throws for a non-array, a non-string or an empty entry, and warns through `console.warn` when `redactKeys` is set without `autoRedact`. Plan 292 chose a warning there because one list is often shared between presets. The docs section is `### redactKeys` in `apps/docs/content/configuration.mdx`. Key names that really hold a dot exist (`{ 'user.email': ... }`), and for those the entry works, so this cannot be an error.

## Scope

In: `resolve-options.ts`, its test under `__tests__/config/`, the docs section, a changeset. Out: path matching in the walker, the pino paths.

## Steps

1. Test: creating the plugin with `autoRedact: true, redactKeys: ['user.nickname']` warns once, naming the entry and the leaf name to use (`nickname`); `['nickname']` and `['x-user-id']` do not warn; without `autoRedact` only the existing warning prints. Assert no change in what is masked.
2. Warn once per plugin instance with every dotted entry in one message. Wording: the entry matches a key that is literally named that, not a nested path, outside `store.pino`; use the last segment to mask the field everywhere. An entry that starts or ends with a dot names no path; leave it out.
3. Say the same in the docs in two sentences.

## Changeset (patch)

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
