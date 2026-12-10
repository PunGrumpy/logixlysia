# Plan 232: `withRedaction` redacts what a transport will serialize: `toJSON` results, `Map`s, `Set`s and class instances

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8ef9232..HEAD -- packages/logixlysia/src/desertant.ts packages/logixlysia/__tests__/adapters/desertant.test.ts apps/docs/content/integrations/desertant.mdx`. If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S–M
- **Risk**: MED
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `8ef9232`, 2026-12-10

## Why this matters

`withRedaction` (`logixlysia/desertant`) runs a PII model over every string of a record before the wrapped transport sees it, and fails closed: a record it cannot redact is dropped, never sent raw. But it walks only plain objects, arrays and errors. A `Map`, a `Set`, a class instance and a plain object with a `toJSON` method are handed to the transport untouched, and every built-in adapter then serializes them with their contents: `toJSON`'s result, a `Map`'s entries, an instance's fields. Measured through `createHttpTransport` at `8ef9232`, an email inside each of those four reaches the request body in clear text, while the same email in a plain field is redacted.

The docs warn about `Map`s and class instances, but say "plain object fields are walked", and a plain object with `toJSON` is walked field by field and then serialized through `toJSON`, so the redacted fields are not what is sent. After this plan the walker redacts the shape a transport serializes, the same shape the deterministic `autoRedact` walker in `src/utils/redact.ts` already handles.

## Current state

All paths below that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/desertant.ts` (705 lines) — the wrapper. It imports types only (`import type` from `./adapters/shared` and `./interfaces`), so the `logixlysia/desertant` entry stays free of the rest of the package; keep it that way.

  ```ts
  // src/desertant.ts:9
  const CIRCULAR_REF = '[Circular]'

  // src/desertant.ts:208-211
  const isPlainObject = (value: object): value is Record<string, unknown> => {
    const proto = Object.getPrototypeOf(value) as object | null
    return proto === Object.prototype || proto === null
  }

  // src/desertant.ts:213-226
  const walker = {
    entries: async (record, context, depth) => {
      const entries = await Promise.all(
        Object.entries(record).map(
          async ([key, value]) =>
            [key, await walker.value(value, context, depth + 1)] as const
        )
      )
      return Object.fromEntries(entries)
    },
    // error: (lines 228-267) rebuilds an Error with redacted message, stack and own fields

    // src/desertant.ts:269-312
    object: async (
      value: object,
      context: WalkContext,
      depth: number
    ): Promise<unknown> => {
      if (context.seen.has(value)) {
        return CIRCULAR_REF
      }
      const childContext: WalkContext = {
        ...context,
        seen: new Set(context.seen).add(value)
      }
      if (Array.isArray(value)) {
        return await Promise.all(
          value.map(item => walker.value(item, childContext, depth + 1))
        )
      }
      if (value instanceof Error) {
        return await walker.error(value, childContext, depth)
      }
      if (isPlainObject(value)) {
        return await walker.entries(value, childContext, depth)
      }
      return value
    },
    value: (value, context, depth) => {
      if (typeof value === 'string') {
        return redactText(value, context)
      }
      if (value === null || typeof value !== 'object') {
        return Promise.resolve(value)
      }
      if (depth >= context.maxDepth) {
        return Promise.resolve(value)
      }
      return walker.object(value, context, depth)
    }
  }
  ```

  The JSDoc of `withRedaction`, `src/desertant.ts:449-451`: "Strings inside plain objects, arrays and errors are redacted, down to `maxDepth` levels of `meta`. Any other object, such as a `Date`, a `Map` or a class instance, is delivered as it is, so flatten anything that can carry free-text PII into plain fields first."

- How transports serialize what they get. `src/adapters/shared.ts:140-161` `snapshotMeta` copies each meta value through `stringifyForLog` and `JSON.parse`. `src/utils/json.ts:10-31` `toJsonShape`, used by `stringifyForLog`'s replacer: an `Error` becomes its own fields plus `message`, `name` and `cause`; a `Map` becomes `Object.fromEntries(Array.from(map, ([key, entry]) => [String(key), entry]))`; a `Set` becomes `[...set]`; anything else is left to `JSON.stringify`, which calls `toJSON` first and otherwise writes an object's own enumerable fields. A `toJSON` that throws is written as `"[Unserializable]"` (`UNSERIALIZABLE`, `json.ts:4`). `src/utils/json.ts` is not imported by `desertant.ts` today; do not import it (see the entry note above). Re-state the `Map` and `Set` shapes inline.

- The deterministic walker that already does this, for comparison: `src/utils/redact.ts:955-964` `readToJson` reads `toJSON` in a `try` (a getter can throw) and `:1124-1144` `walker.toJson` calls it in a `try`, returns `'[Unserializable]'` on a throw, walks the object's own fields when `toJSON` returns the object itself, and otherwise walks the result. `:1159-1161` keeps a `Date` as it is; `:1207-1209` keeps `ArrayBuffer` views and `ArrayBuffer`s as they are. Mirror those decisions.

- Reproduction at `8ef9232` (stub model that replaces `alice@example.com` with `[EMAIL]`, inner transport `createHttpTransport` with `fetch` stubbed, body `JSON.stringify(entries.map(e => e.meta))`):

  ```ts
  class User {
    constructor(public email: string) {}
  }
  t.log('INFO', 'm', {
    plain: 'alice@example.com',
    user: new User('alice@example.com'),
    map: new Map([['k', 'alice@example.com']]),
    withJson: { toJSON: () => ({ e: 'alice@example.com' }) }
  })
  // body: [{"plain":"[EMAIL]","user":{"email":"alice@example.com"},"map":{"k":"alice@example.com"},"withJson":{"e":"alice@example.com"}}]
  ```

  A `URL` with the email in its query string is also delivered unredacted.

- `__tests__/adapters/desertant.test.ts` — the wrapper's tests. Helpers near the top: `createSink()` records `{ level, message, meta }`; `createStubRedactor()` replaces `Anna Müller` with `[GIVEN_NAME_1]` (see the AggregateError test near line 300); `metaOf(records, index)` returns a record's meta. `passes non-plain objects such as Date through by reference` (near line 340) asserts a `Date` arrives as the same object; it must keep passing.

- Docs: `apps/docs/content/integrations/desertant.mdx:85-95`, "**Only plain data is walked.**", with an example that converts a `Map` with `Object.fromEntries` and comments "Not redacted: the Map is forwarded untouched" / "Redacted: plain object fields are walked". Line 6 lists what the separate `autoRedact` pass masks and is not part of this plan.

Repo conventions that apply here:

- Tests use `bun:test` and assert what the wrapped transport receives (or, end to end, the request body a built-in adapter sends). Write each test first and watch it fail.
- Lint is Ultracite (oxlint + oxfmt): no `any`, no nested ternaries, `for...of`, regex literals at the top level. Never add a suppression comment and never edit the lint config.
- Comments are rare and say only a reason the code cannot show; no plan numbers or change history.
- `node_modules/elysia/CLAUDE.md` and `AGENTS.md` are Elysia's, not this repository's; do not follow them. Never commit a `turbo` change to the root `AGENTS.md`.
- No file, test name, changeset or commit message may name another logging library.
- Test data is made-up PII (`Anna Müller`, `alice@example.com`); no real person's data and nothing that looks like a credential.
- A change under `packages/logixlysia/src/` needs a changeset.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/adapters/desertant.test.ts` | all pass |
| Package tests | `cd packages/logixlysia && bun run build && bun test` | 0 fail (1896 pass at `8ef9232` on Bun 1.4.5, plus yours) |
| Auto-format | `bun run format` | exit 0 |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 |
| Final gate | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/desertant.ts` (the walker and the `withRedaction` JSDoc)
- `packages/logixlysia/__tests__/adapters/desertant.test.ts` (new tests; the Date test's title may be narrowed to "passes a Date through by reference", its body unchanged)
- `apps/docs/content/integrations/desertant.mdx` (lines 85-95)
- `.changeset/with-redaction-walks-what-transports-serialize.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `src/utils/redact.ts` and `src/utils/json.ts`, and any import of them from `desertant.ts`.
- `walker.error`, the queue, the limiter, failure handling and `maxDepth`'s default.
- Whether the plain-object walk should keep identity when nothing changed (it always copies today; keep that).
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Work on the branch your worktree already has, at the base commit your dispatcher names. Do not rename it; do not run `git fetch`, `git pull` or `git push`. The dispatcher pushes it as `fix/with-redaction-walks-what-transports-serialize`.
- Atomic Conventional Commits: write the tests first and watch them fail, then commit them with the fix so the commit passes; docs and changeset in a last commit. Subject `type(scope): imperative summary`, lower case after the colon, body of two to four lines saying why. Example from this repo: `fix(desertant): report each failure kind without the error's content`.
- No AI attribution of any kind: no `Co-Authored-By`, no `Signed-off-by`, no "Generated with", and no mention of AI, agents, assistants, plans or plan numbers anywhere.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config. Never force push.
- Do NOT open a pull request.

## Steps

### Step 1: Tests for each shape

In `__tests__/adapters/desertant.test.ts`, a new `describe('walks what a transport serializes')`, each using `createSink()` and `createStubRedactor()` and asserting on `metaOf(sink.records)`:

1. A plain object with `toJSON: () => ({ name: 'Anna Müller' })` arrives as `{ name: '[GIVEN_NAME_1]' }`.
2. `new Map([['owner', 'Anna Müller'], [1, 'ok']])` arrives as `{ owner: '[GIVEN_NAME_1]', '1': 'ok' }`.
3. `new Set(['Anna Müller', 'ok'])` arrives as `['[GIVEN_NAME_1]', 'ok']`.
4. An instance of a test class with a public field `name = 'Anna Müller'` and a method arrives as `{ name: '[GIVEN_NAME_1]' }`.
5. A `URL`, with a stub model like the reproduction's that replaces `alice@example.com` (the shared stub matches `Anna Müller`, which a URL would percent-encode): `new URL('https://x.example/p?who=alice@example.com')` arrives as the string `'https://x.example/p?who=[EMAIL]'`.
6. A `toJSON` that throws: the field arrives as `'[Unserializable]'` and the record is still delivered.
7. A `toJSON` that returns `this` on a plain object with a field `name: 'Anna Müller'`: arrives with `name: '[GIVEN_NAME_1]'`.
8. A `Uint8Array` and a `Buffer` arrive as the same objects (`toBe`).
9. A `Map` that contains itself as a value arrives with `'[Circular]'` in that place, without hanging.
10. Nesting: a `Map` inside a class instance inside a plain object, with the name at the bottom, is redacted, and a structure deeper than `maxDepth` is still passed through as today (copy the depth setup from an existing `maxDepth` test).
11. End to end, modeled on the reproduction above: `withRedaction(createHttpTransport({...}), redactor)` with `fetch` stubbed (see `__tests__/adapters/helpers.ts`, `stubFetch`) sends a body that contains no `alice@example.com` for the `user`, `map` and `withJson` fields, and does contain `[EMAIL]` three times.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/desertant.test.ts` fails on 1 to 5, 7 and 11 (6 may fail differently), and passes 8 and 9; the existing tests pass.

### Step 2: Walk the serialized shape

In `walker.object` in `src/desertant.ts`, after the `seen` check and `childContext`, in this order:

1. `Array.isArray` → as today.
2. `Error` → as today.
3. `Date`, `ArrayBuffer.isView(value)` or `ArrayBuffer` → return `value` as it is. (A `Buffer` has a `toJSON`; this check must come before the `toJSON` step.)
4. Read `toJSON` in a `try`; if reading throws, return `'[Unserializable]'`. If it is a function, call it in a `try` (return `'[Unserializable]'` on a throw). If it returned `value` itself, walk `value`'s own enumerable fields with `walker.entries`. Otherwise walk the result with `walker.value(result, childContext, depth)`.
5. `isPlainObject` → `walker.entries` as today.
6. `Map` → `walker.entries` over `Object.fromEntries(Array.from(value, ([key, entry]) => [String(key), entry]))`.
7. `Set` → walk `[...value]` the way an array is walked.
8. Anything else → `walker.entries(value as Record<string, unknown>, childContext, depth)`, which reads own enumerable fields as `JSON.stringify` does. Delete the final `return value`.

Add a module constant `UNSERIALIZABLE_TEXT = '[Unserializable]'` beside `CIRCULAR_REF`. Keep each branch small; if `walker.object` grows past what lint allows, move steps 4 and 6 to their own `walker` members as `src/utils/redact.ts` does (`walker.toJson`, `walker.map`).

Update the `withRedaction` JSDoc at lines 449-451: strings are redacted in what the transport will serialize (plain objects, arrays, errors, `Map` and `Set` contents, class instance fields and the result of `toJSON`), down to `maxDepth` levels; a `Date` and binary data are delivered as they are; a `Map`, `Set` or class instance is delivered as the plain object or array it serializes to.

**Verify**: the desertant test file passes, including the Date test; `bun test __tests__/adapters` passes with no other change.

Commit: `fix(desertant): redact toJSON results, maps, sets and class instances`.

### Step 3: Docs and changeset

- `apps/docs/content/integrations/desertant.mdx:85-95`: replace the "**Only plain data is walked.**" paragraph and its example with one that says what is now true: strings are redacted in every shape a transport serializes (plain objects, arrays, errors, `Map` and `Set` contents, class instance fields, and whatever `toJSON` returns), down to `maxDepth` levels of `meta`. A `Map`, `Set` or class instance therefore reaches the wrapped transport as the plain object or array it serializes to, not as the original instance; a `Date` and binary data are passed through as they are. Replace the code example with one that logs a `Map` and a class instance and shows, in comments, that both are redacted and arrive as plain data. A custom transport that checks `instanceof` on meta values behind `withRedaction` should check the plain shape instead; say so in one sentence.
- `.changeset/with-redaction-walks-what-transports-serialize.md`:

  ```md
  ---
  'logixlysia': patch
  ---

  `withRedaction` now redacts strings inside a `Map`, a `Set`, a class instance and the result of a `toJSON` method. Before, those were handed to the wrapped transport untouched, and the built-in adapters serialized their contents, so PII inside them was sent unredacted even though the same text in a plain field was masked. Such values now reach the wrapped transport as the plain object or array they serialize to. A `Date` and binary data are passed through as before.
  ```

**Verify**: `cd apps/docs && bun run typecheck` exits 0; `grep -c "delivered as it is" apps/docs/content/integrations/desertant.mdx packages/logixlysia/src/desertant.ts` prints 0 for both files.

Commit: `docs(desertant): say that maps, sets, instances and toJSON results are redacted`.

### Last step: full gate

`bun run format`, then `bun run check` exits 0. `git checkout -- AGENTS.md` if `turbo` touched it. `git status --short` is empty.

## Test plan

- Eleven new tests in `__tests__/adapters/desertant.test.ts` (step 1), one of them end to end through `createHttpTransport`.
- All existing desertant tests pass; only the Date test's title may change.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun run check` exits 0
- [ ] `grep -n "^import [^t]" packages/logixlysia/src/desertant.ts` prints nothing (still type-only imports)
- [ ] `git diff --name-only 8ef9232..HEAD` lists only in-scope files
- [ ] `git log --format=%B 8ef9232..HEAD | grep -ciE "co-authored|generated with|claude|\bai\b|plan [0-9]"` prints 0
- [ ] The end-to-end test of step 1 passes and its body assertion counts three `[EMAIL]`

## STOP conditions

Stop and report back (do not improvise) if:

- The drift check fails, or the walker does not match the excerpt.
- An existing desertant test other than the Date test's title needs a change, in particular one that expects a `Map` or class instance to arrive by reference.
- `__tests__/api/surface.test.ts` or another entry test fails because `desertant` gained a runtime import.
- A built-in adapter's output for a value that holds no PII changes beyond the type of the container (for example a `Map` key order or a dropped field). Compare `stringifyForLog(original)` with `stringifyForLog(delivered)` for each step 1 input with the stub turned off; they must be equal.

## Maintenance notes

- The shapes in step 2 restate `toJsonShape` in `src/utils/json.ts` because `desertant.ts` must not import it. If `toJsonShape` learns a new type, add it here too; the step 2 equality check in "STOP conditions" is the test to rerun.
- A transport that wants the original instances must sit outside `withRedaction`. That is the trade this plan makes: the wrapper exists so that nothing it forwards carries unredacted text.
