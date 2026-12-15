# Plan 293: `log.mergeContext(null)` is ignored instead of failing the request

> **Drift check (run first)**: `git diff --stat 612274d..origin/main -- packages/logixlysia/src/context/request-context.ts`. Any change to `mergeContext` is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug
- **Branch**: `improve/p20a-293-merge-context-ignores-non-objects`
- **Planned at**: commit `612274d`, 2026-12-15

## Why this matters

Logging must never fail the work it describes (the AI middleware says so in `src/ai.ts`). `log.mergeContext(partial)` calls `Object.keys(partial)` with no guard (`src/context/request-context.ts:~119`), so `log.mergeContext(JSON.parse(body).meta)` with a `null` `meta` throws `null is not an object (evaluating 'Object.keys(partial)')` and the request answers 500. The TypeScript type says `Record<string, unknown>`, but the values come from runtime data.

After this plan, `mergeContext` with `null`, `undefined`, a primitive, or an array does nothing. Check what `getContext` and the `setContext`-style siblings in the same object do with the same input, and make every method on the request logger that takes a fields object behave the same way (`grep -n "Object.keys\|Object.entries" src/context/request-context.ts src/index.ts` around the logger's methods). No warning: a silent no-op matches how an empty object is already treated (`if (Object.keys(partial).length === 0) return`).

## Steps

1. Tests in `__tests__/context/request-context.test.ts` (store level: `mergeContext(request, null)` etc. leave the bag unchanged and do not throw) and one plugin-level test (follow an existing `__tests__/plugin` test that calls `log.mergeContext` in a handler): a handler that calls `log.mergeContext(null as never)` answers 200 and its access line is written. Red on main.
2. Guard at the top of `mergeContext`: return unless `partial` is a non-null object that is not an array. Apply the same guard to sibling methods that take a fields object, if any crash the same way (prove each with a test first; skip those that do not crash).
3. `bun run check`.

## Changeset

`.changeset/merge-context-ignores-non-objects.md`, patch: "`log.mergeContext()` with `null`, `undefined` or another value that is not an object no longer throws and fails the request. It does nothing, as an empty object does."

## Done criteria

Red/green shown; `bun run check` exits 0; diff limited to `src/context/request-context.ts` (plus any sibling proved to crash), tests, changeset.

## STOP conditions

A sibling method's crash is in `src/index.ts` lines 860–1110 (another session is editing that range): report it instead of changing it.

## Delivery (same for every plan in this set)

- Work in your own git worktree. Run `bun install` first; a fresh worktree has no `node_modules`.
- Branch from `origin/main` as `improve/p20a-<nnn>-<slug>` (the plan names it).
- Atomic Conventional Commits that read like a person wrote them, e.g. `test(redact): …` then `fix(redact): …`, or one `fix(...)` commit when the test and fix belong together. **No AI attribution of any kind**: no `Co-Authored-By` trailer, no "Generated with" line.
- Do not mention the reference logging library this repo is compared with in code, comments, commits or the changeset.
- Every diff that touches `packages/logixlysia/` adds `.changeset/<slug>.md`:
  ```
  ---
  'logixlysia': patch
  ---

  <one paragraph, plain English, what a user sees change>
  ```
- Prove the new test fails on `main`'s source: stash or revert only the `src/` change, run the test, see it fail, restore.
- Gate: from the repo root `bun run check` must exit 0 (lint, changeset check, lockfile check, typecheck, build, tests). Never disable a lint rule or edit lint config; change the code until lint passes. Comment only a non-obvious why.
- Do not edit anything under `plans/`. Do not push and do not open a PR; the reviewer does that.
- Report format:
  ```
  STATUS: COMPLETE | STOPPED
  STEPS: per step, done/skipped + command result
  STOPPED BECAUSE: (only if STOPPED)
  FILES CHANGED: list
  RED/GREEN: the test command and its result on main's src and on the branch
  NOTES: deviations, surprises, judgment calls
  ```
