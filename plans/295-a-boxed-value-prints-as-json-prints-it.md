# Plan 295: A boxed string or number prints the same way next to an `Error` as alone

> **Drift check (run first)**: `git diff --stat 612274d..origin/main -- packages/logixlysia/src/utils/json.ts`. Any change to `unboxPrimitive` or `BOX_VALUE_OF` is a STOP condition.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: bug (deferred from plan 279, nineteenth pass)
- **Branch**: `improve/p20a-295-boxed-values-print-as-json-does`
- **Planned at**: commit `612274d`, 2026-12-15

## Why this matters

`stringifyForLog` (`src/utils/json.ts`) writes a plain value with `JSON.stringify` and falls back to a replacer when the value holds something JSON cannot write as is (an `Error`, a `Map`, a BigInt). On the replacer path, `unboxPrimitive` (`:~123`) unwraps a `String`/`Number`/`Boolean`/`BigInt` box with the intrinsic prototype method from `BOX_VALUE_OF`. `JSON.stringify` instead converts a String box with `ToString` and a Number box with `ToNumber`, which call the instance's own `toString`/`valueOf`. So one value prints two ways: a masking wrapper `Object.assign(new String('hunter2'), { toString: () => '***' })` logs as `{"password":"***"}` alone and as `{"password":"hunter2","err":{…}}` when the record also carries an error. That is a secret written because of what sits beside it.

After this plan, the replacer path converts boxes the way JSON does: String box → `String(value)`, Number box → `Number(value)`, Boolean box → its intrinsic value (JSON reads the internal slot; no override applies), BigInt box → its decimal string as today. A conversion that throws still becomes `[Unserializable]` as today.

## Current state

```ts
// src/utils/json.ts ~110-137
const BOX_VALUE_OF: Record<string, (this: unknown) => unknown> = { … }   // keyed by Object.prototype.toString tag
const unboxPrimitive = (value: object): unknown => {
  try {
    const valueOf = BOX_VALUE_OF[Object.prototype.toString.call(value)]
    if (valueOf === undefined) return undefined
    const primitive = valueOf.call(value)
    return typeof primitive === 'bigint' ? primitive.toString() : primitive
  } catch { return undefined }
}
```

Used once, in `stringifyWithReplacer` (`:~173`).

## Steps

1. Test in `__tests__/utils/json.test.ts`: for a String box with an own `toString` and a Number box with an own `valueOf`, `stringifyForLog({ v: box })` equals `stringifyForLog({ v: box, err: new Error('e') })` minus the `err` field, and both equal what `JSON.stringify({ v: box })` writes. Also a plain `new String('a')`, `new Number(1)`, `new Boolean(false)`, `Object(1n)` next to an Error write `"a"`, `1`, `false`, `"1"` (unchanged). Red on main for the override cases.
2. Change `BOX_VALUE_OF`'s String and Number entries (or `unboxPrimitive`) so String uses `String(value)` and Number uses `Number(value)`; keep the tag check that decides what is a box. Keep the `try`/`catch`: a throwing override must give `undefined` → the existing fallback, and add a test that it ends as `[Unserializable]` in its own place, the rest of the line written.
3. `bun run check`.

## Changeset

`.changeset/boxed-values-print-as-json-does.md`, patch: "A `String` or `Number` object with its own `toString` or `valueOf`, such as a wrapper that masks a secret, is written the same way whether or not the record also carries an error. Before, next to an `Error` it was written as the value inside it."

## Done criteria

Red/green shown; `bun run check` exits 0; diff limited to `src/utils/json.ts`, its test, changeset.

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
