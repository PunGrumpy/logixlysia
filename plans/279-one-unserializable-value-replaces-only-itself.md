# Plan 279: One value that cannot be serialized replaces only itself, not the whole line or the whole `context`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/utils/json.ts packages/logixlysia/src/logger/create-logger.ts packages/logixlysia/__tests__/utils/json.test.ts packages/logixlysia/__tests__/adapters/shared.test.ts packages/logixlysia/__tests__/adapters/sentry.test.ts packages/logixlysia/__tests__/plugin/never-throws.test.ts packages/logixlysia/__tests__/plugin/json-console.test.ts packages/logixlysia/__tests__/testing/memory-transport.test.ts apps/docs/content/adapters/overview.mdx apps/docs/content/configuration.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: MED
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

A handler logs an object that holds one value JSON cannot write: a client object whose `toJSON` throws, a lazy getter that throws once a session is closed. With `autoRedact` off (the default), that one value throws inside `stringifyForLog`, and the single `try` around the whole stringify replaces **the entire value** with `"[Unserializable]"`:

- With `consoleFormat: 'json'`, the console prints the bare string `"[Unserializable]"` instead of the line. After `log.mergeContext({ upstream: bad })`, every later line of that request, the access line included, is lost the same way.
- A transport receives `context: "[Unserializable]"`, so every other context field (`orderId`, `requestId`, ...) is gone. The memory transport from `logixlysia/testing` turns that string into `context: {}`.
- With the text console, a nested getter that throws drops the whole line, and `onError` gets `sink: 'format'`.

`apps/docs/content/adapters/overview.mdx:60` already promises the value "is replaced by `"[Unserializable]"` for that field only". After this plan that promise holds at any depth, on every sink: only the value that failed becomes `"[Unserializable]"`, and the rest of the line or record is kept. Plain values are written byte for byte as before.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**Observed at `1f3f0d3`** (Bun 1.4.5, Elysia 1.4) with `bad = { toJSON() { throw new Error('nope') } }`, `consoleFormat: 'json'`, a memory transport:

- `log.info('order placed', { orderId: 'o-1', upstream: bad })` printed `"[Unserializable]"` on the console; the memory record had message `order placed` and `context: {}`.
- `log.mergeContext({ upstream: bad })` printed `"[Unserializable]"` in place of the access line.
- Text console, `log.info('checkout', { orderId: 'o-1', user: { id: 7, get profile() { throw new Error('x') } } })`: the `checkout` line was not printed and `onError` got `sink: 'format'`.

A prototype of Steps 2 and 3 printed `{"...","message":"order placed",...,"context":{"orderId":"o-1","upstream":"[Unserializable]"}}`, kept the access line with `"context":{"upstream":"[Unserializable]"}`, and printed the text line with `└─ user.profile  [Unserializable]`. The whole package suite then had exactly the four failures Step 1 updates, and nothing else.

**The stringify.** `src/utils/json.ts` (134 lines). The fast path for plain data, and the replacer path for anything else:

```ts
// src/utils/json.ts:1-4
const CIRCULAR_REF = '[Circular]'
const DEPTH_TEXT = '[Depth]'
const MAX_DEPTH = 64
const UNSERIALIZABLE = '"[Unserializable]"'
```

```ts
// src/utils/json.ts:72-110
const stringifyWithReplacer = (value: unknown): string => {
  const levels: OpenLevel[] = []
  const seen = new Set<unknown>()
  try {
    return (
      JSON.stringify(
        value,
        // A `function`, not an arrow, so `this` is the object holding `current`.
        function replacer(
          this: unknown,
          _key: string,
          current: unknown
        ): unknown {
          if (typeof current === 'bigint') {
            return current.toString()
          }
          if (typeof current !== 'object' || current === null) {
            return current
          }
          while (levels.length > 0 && levels.at(-1)?.plain !== this) {
            seen.delete(levels.pop()?.origin)
          }
          if (seen.has(current)) {
            return CIRCULAR_REF
          }
          if (levels.length >= MAX_DEPTH) {
            return DEPTH_TEXT
          }
          const plain = toJsonShape(current)
          levels.push({ origin: current, plain })
          seen.add(current)
          return plain
        }
      ) ?? ''
    )
  } catch {
    return UNSERIALIZABLE
  }
}
```

`JSON.stringify` reads each property (running a getter) and calls a child's `toJSON` itself, **before** the replacer sees the child. So a throw there cannot be caught in the replacer: it unwinds to the outer `catch`, which replaces the whole value. `toJsonShape` (`src/utils/json.ts:10-31`) turns an `Error`, `Map` or `Set` into a plain shape and returns any other object unchanged. `stringifyForLog` (`src/utils/json.ts:123-134`) tries plain `JSON.stringify` when `isPlainJson` says the value is plain, and falls back to `stringifyWithReplacer`; `isPlainJson` already returns `false` for anything with a `toJSON` other than a `Date`, and a throwing getter there is caught (`:130-132`).

**Who calls it.** Every sink goes through `stringifyForLog`, so the fix in one place covers them:

- `src/output/json-line.ts:53` — the JSON console line is one `stringifyForLog` over the whole line object.
- `src/adapters/shared.ts:140-161` — `snapshotMeta` stringifies each top-level key of `meta` separately (`context`, `request`, ...). A bad value anywhere inside `context` turns the whole `context` key into the string `"[Unserializable]"`.
- `src/testing.ts:124-126` — the memory transport calls `snapshotMeta`, then `isRecordObject(context) ? context : {}`, so a string `context` becomes `{}`.

**The text console.** `src/logger/create-logger.ts:464-500`:

```ts
// src/logger/create-logger.ts:464-480
const CIRCULAR_REF = '[Circular]'

/** `ancestors` holds only the objects on the current path, so a shared sibling still expands. */
const collectContextEntries = (
  obj: Record<string, unknown>,
  prefix: string,
  depthRemaining: number,
  shortenStrings: boolean,
  ancestors = new WeakSet<object>()
): [string, string][] => {
  const out: [string, string][] = []
  ancestors.add(obj)
  for (const [k, v] of Object.entries(obj)) {
    const safeKey = sanitizeLogText(k, MAX_KEY_LENGTH)
    const key = prefix ? `${prefix}.${safeKey}` : safeKey
    const expandable = isExpandableObject(v) && depthRemaining > 1
```

`Object.entries` runs every getter; one that throws aborts the whole line. A leaf value is printed through `stringifyTreeValue` → `sanitizeLogText`, which ends in `stringifyForLog` for objects, so a leaf is covered by the json.ts fix.

**With `autoRedact` on** the record is first copied by `src/utils/redact.ts`, which already isolates each failure (`redact.ts:1095-1105` reads each getter in its own `try`; `__tests__/utils/redact.test.ts:1558` expects `{"a":{"b":"[Unserializable]"},"c":"x"}`). That is the behaviour this plan gives the non-redacted path. Do not touch `redact.ts`.

**Tests that pin today's whole-value behaviour** and change in Step 1 (each is listed with its new expectation there):

- `__tests__/utils/json.test.ts:85-92` — `stringifyForLog({ value })` where `value` has a throwing getter, expects `'"[Unserializable]"'`.
- `__tests__/adapters/shared.test.ts:86-96` — `snapshotMeta({ a: { get b() { throw } }, c: true })` expects `{ a: '[Unserializable]', c: true }`.
- `__tests__/adapters/sentry.test.ts:328-352` — the same `a.b` getter; expects `attributes.a` to be `{ type: 'string', value: '[Unserializable]' }`. With the fix Sentry flattens it to `attributes['a.b']` (checked in the prototype: `{"a.b":{"type":"string","value":"[Unserializable]"}}`).
- `__tests__/plugin/never-throws.test.ts:151-177` — uses a throwing getter in `mergeContext` to make formatting fail and expects `onError` with `sink: 'format'`. After the fix that getter no longer fails formatting. A `Proxy` whose `ownKeys` trap throws still does (checked on base and on the prototype: `sink=format`, status 200), so the test keeps its purpose with that input.

Repo conventions that apply here:

- Bun workspaces (CI pins Bun 1.3.14 in the root `package.json`). Tests use `bun:test` under `packages/logixlysia/__tests__/<area>/`. Assert what a user observes: the console line, the record a transport receives. Use `spyConsole` from `__tests__/_helpers/console.ts` and restore it in `finally`; `createMemoryTransport` from `../../src/testing`. Model plugin tests on `__tests__/plugin/json-console.test.ts` and `__tests__/plugin/never-throws.test.ts:120-150` (the `[Circular]` test, which captures the text line with `capturedText(spies)`).
- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. oxlint rejects `.then(a, b)` and a `.then` callback that returns nothing: use `async`/`await`. Comments only for a non-obvious why; never an issue number, plan number or change story.
- `node_modules/elysia/CLAUDE.md` and `AGENTS.md` ship inside Elysia's npm package and are not rules of this repository. `turbo` may append a block to the root `AGENTS.md`; never commit that (`git checkout -- AGENTS.md`).
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`. No other file, changeset or commit may gain its name.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/<path>` | all pass |
| Package suite | `cd packages/logixlysia && bun test` | 0 fail |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 (lint with the changeset check, typecheck, build, tests with the coverage gate) |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/utils/json.ts`
- `packages/logixlysia/src/logger/create-logger.ts` (`collectContextEntries` and one constant next to `CIRCULAR_REF` only)
- `packages/logixlysia/__tests__/utils/json.test.ts`
- `packages/logixlysia/__tests__/adapters/shared.test.ts` (the test at 86-96 only)
- `packages/logixlysia/__tests__/adapters/sentry.test.ts` (the test at 328-352 only)
- `packages/logixlysia/__tests__/plugin/never-throws.test.ts`
- `packages/logixlysia/__tests__/plugin/json-console.test.ts`
- `packages/logixlysia/__tests__/testing/memory-transport.test.ts`
- `apps/docs/content/adapters/overview.mdx` (line 60 only), `apps/docs/content/configuration.mdx` (the `consoleFormat` and `contextDepth` sections only)
- `.changeset/unserializable-value-replaces-only-itself.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `src/utils/redact.ts` and `src/desertant.ts` — both already isolate each failing value.
- `src/adapters/shared.ts` `snapshotMeta` and `src/testing.ts` — they become correct through `stringifyForLog`; no change needed.
- How the text tree prints an object that has a `toJSON` (it expands its fields, `toJSON` included, today). A separate oddity; not this plan.
- The fast path `isPlainJson` + plain `JSON.stringify`: plain data must keep going through it unchanged.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p19b-279-unserializable-value` from `origin/main` (`git switch -c improve/p19b-279-unserializable-value origin/main`).
- Conventional Commits, one commit per logical unit, lower case after the colon, a body in plain prose wrapped at 72 columns that says why. Example subject from this repo: `fix(desertant): report each failure kind without the error's content`. NO attribution trailers of any kind (no `Co-Authored-By`, no "Generated with" line) and no mention of AI, agents, plans or plan numbers anywhere.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- The failing tests are committed together with the fix (one `fix` commit), not after it.
- Do not push and do not open a pull request; the reviewer does.

## Steps

### Step 1: Write the failing tests and update the four pinned ones

Use `const bad = { toJSON: () => { throw new Error('nope') } }` and a getter that throws (`{ get broken(): never { throw new Error('nope') } }`) as inputs.

`__tests__/utils/json.test.ts`:

1. Change the test at lines 85-92: rename it `replaces only the value whose getter throws` and expect `stringifyForLog({ value })` to be `'{"value":{"broken":"[Unserializable]"}}'`.
2. `replaces only the child whose toJSON throws` — `stringifyForLog({ ok: 1, bad })` is `'{"ok":1,"bad":"[Unserializable]"}'`.
3. `replaces a failing value at any depth and in arrays` — `stringifyForLog({ a: { b: [1, bad, 3] }, c: 'x' })` is `'{"a":{"b":[1,"[Unserializable]",3]},"c":"x"}'`.
4. `keeps the siblings of a value that fails inside an Error, Map and Set` — `stringifyForLog({ m: new Map([['k', bad]]), s: new Set([bad]), n: 1n })` is `'{"m":{"k":"[Unserializable]"},"s":["[Unserializable]"],"n":"1"}'`.
5. `calls toJSON as JSON does` — for `const value = { at: { toJSON: (key: string) => ({ key, toJSON: () => 'never' }) } }`, `stringifyForLog(value)` equals `JSON.stringify(value)` (which is `'{"at":{"key":"at"}}'`: `toJSON` gets the key, and the object it returns is not passed through its own `toJSON`). Also add `{ when: new Date(0), list: [new Date(0)] }` to the same test with the same equality.
6. Keep the test at lines 68-75 as it is: a value whose **own** `toJSON` throws at the top level is still `'"[Unserializable]"'` (there is nothing else to keep).

`__tests__/adapters/shared.test.ts:86-96`: rename the test `replaces only the value whose getter throws, at any depth` and expect `{ a: { b: '[Unserializable]' }, c: true }`.

`__tests__/adapters/sentry.test.ts:344-347`: expect `items[0]?.attributes['a.b']` to equal `{ type: 'string', value: '[Unserializable]' }`, and add `expect(items[0]?.attributes.a).toBeUndefined()`.

`__tests__/plugin/never-throws.test.ts`:

7. In the test at 151-177, replace the `nested` object with `const nested = new Proxy({}, { ownKeys: () => { throw new Error('keys') } })` (and drop the `Object.defineProperty` block). Keep its assertions.
8. Add next to it `a throwing getter in nested context is printed as [Unserializable] and the line is kept`, modelled on the `[Circular]` test at 120-150: text console (no `consoleFormat`), `contextDepth: 2`, an `onError` mock; the route calls `log.info('checkout', { orderId: 'o-1', user })` with `user = { id: 7, get profile(): never { throw new Error('session closed') } }`. Expect `onError` not called, a captured line containing `checkout`, `orderId  o-1`, `user.id  7` and `user.profile  [Unserializable]`, and no captured text containing `session closed`.

`__tests__/plugin/json-console.test.ts` (read the file's helpers first and reuse them):

9. `a value that cannot be serialized is replaced in its place and the line is kept` — `consoleFormat: 'json'`; a route calls `log.info('order placed', { orderId: 'o-1', upstream: bad })`. Parse the `order placed` line: `message` is `order placed`, `context` is `{ orderId: 'o-1', upstream: '[Unserializable]' }`.
10. `a merged value that cannot be serialized keeps the access line` — the route calls `log.mergeContext({ upstream: bad })` and returns `'ok'`. The access line parses to an object with `status` 200 and `context.upstream` `'[Unserializable]'`.

`__tests__/testing/memory-transport.test.ts`:

11. `keeps the other context fields when one value cannot be serialized` — an app with the plugin (`disableFileLogging: true`, `disableInternalLogger: true`, `transports: [memory]`) and a route that calls `log.info('order placed', { orderId: 'o-1', upstream: bad })`. The record with that message has `context` equal to `{ orderId: 'o-1', upstream: '[Unserializable]' }`.

**Verify**: `cd packages/logixlysia && bun test __tests__/utils/json.test.ts __tests__/adapters/shared.test.ts __tests__/adapters/sentry.test.ts __tests__/plugin/never-throws.test.ts __tests__/plugin/json-console.test.ts __tests__/testing/memory-transport.test.ts` → fails. The failures must be exactly tests 1-4, 8-11 and the `shared`/`sentry` changes. Tests 5, 6 and 7 pass already (5 guards the fix against changing how `toJSON` is called). If test 5, 6 or 7 fails, or any other test fails, STOP.

### Step 2: Read each child in its own `try` in `stringifyWithReplacer`

In `src/utils/json.ts`:

1. Keep the text and the JSON form of the marker apart:

   ```ts
   const UNSERIALIZABLE_TEXT = '[Unserializable]'
   const UNSERIALIZABLE = `"${UNSERIALIZABLE_TEXT}"`
   ```

2. Above `interface OpenLevel`, add two helpers. `readChild` reads one child the way `JSON.stringify` would, `toJSON` included, inside a `try`; `readChildren` returns a copy of an object or array whose children were read that way:

   ```ts
   /**
    * Reads a child as `JSON.stringify` would, `toJSON` included, so a getter
    * or `toJSON` that throws replaces that child alone.
    */
   const readChild = (holder: object, key: string): unknown => {
     try {
       const child: unknown = Reflect.get(holder, key)
       if (
         typeof child === 'object' &&
         child !== null &&
         typeof (child as { toJSON?: unknown }).toJSON === 'function'
       ) {
         const result: unknown = (
           child as { toJSON: (key: string) => unknown }
         ).toJSON(key)
         // JSON.stringify calls `toJSON` once per value; wrapped, the result's
         // own `toJSON` is not called again.
         return { toJSON: () => result }
       }
       return child
     } catch {
       return UNSERIALIZABLE_TEXT
     }
   }

   const readChildren = (shape: object): object => {
     if (Array.isArray(shape)) {
       return Array.from({ length: shape.length }, (_, index) =>
         readChild(shape, String(index))
       )
     }
     // fromEntries defines own properties, so an own `__proto__` key stays a key.
     return Object.fromEntries(
       Object.keys(shape).map(key => [key, readChild(shape, key)])
     )
   }
   ```

3. In the replacer, replace `const plain = toJsonShape(current)` with a guarded read, so an `Error` whose own field getter throws, or a `Map` whose iteration throws, replaces only that value:

   ```ts
   let plain: object
   try {
     plain = readChildren(toJsonShape(current))
   } catch {
     return UNSERIALIZABLE_TEXT
   }
   ```

   The rest of the replacer (`levels`, `seen`, `[Circular]`, `[Depth]`) stays as it is. `levels` now holds the copy as `plain`, which is the object `JSON.stringify` passes as `this` to the children's replacer calls, so the ancestor bookkeeping keeps working. `seen` still holds the original objects, because the copy stores the original children.

4. Update the doc comment of `stringifyForLog` (`:112-122`): "Anything else that fails, such as a throwing `toJSON` or getter, becomes "[Unserializable]" in its own place; the rest of the value is written."

Do not change `isPlainJson` or the fast path in `stringifyForLog`.

**Verify**: `cd packages/logixlysia && bun test __tests__/utils/json.test.ts __tests__/adapters/shared.test.ts __tests__/adapters/sentry.test.ts __tests__/plugin/json-console.test.ts __tests__/testing/memory-transport.test.ts` → 0 fail. `__tests__/plugin/never-throws.test.ts` still fails only test 8.

### Step 3: Read each context field in its own `try` in the text tree

In `src/logger/create-logger.ts`, add `const UNSERIALIZABLE_TEXT = '[Unserializable]'` under `CIRCULAR_REF` (line 464), and in `collectContextEntries` replace the `for (const [k, v] of Object.entries(obj))` loop head with:

```ts
for (const k of Object.keys(obj)) {
  let v: unknown
  try {
    v = obj[k]
  } catch {
    v = UNSERIALIZABLE_TEXT
  }
```

The loop body below stays as it is. `Object.keys` itself can still throw (a `Proxy` whose `ownKeys` throws); that is the format failure test 7 relies on, and it stays a format failure.

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin/never-throws.test.ts __tests__/logger` → 0 fail. Then `cd packages/logixlysia && bun test` → 0 fail. If any test outside the Step 1 list fails, STOP: plain output must not change.

Commit: `fix(output): replace only the value that cannot be serialized` (source and all test files). The body says what was lost before (the whole JSON line, the whole `context` in transport records, the text line) and that plain values are written as before.

### Step 4: Docs and changeset

- `apps/docs/content/adapters/overview.mdx:60`: change "is replaced by `"[Unserializable]"` for that field only" to "is replaced by `"[Unserializable]"` in its own place, at any depth, and the rest of the record is kept". Leave the rest of the bullet as it is.
- `apps/docs/content/configuration.mdx`, section `consoleFormat` (line 221, the paragraph that starts "The JSON line ignores"): append "A value that cannot be serialized, such as one whose getter or `toJSON` throws, is written as `"[Unserializable]"` in its place, and the rest of the line is kept."
- `apps/docs/content/configuration.mdx`, section `contextDepth` (line 315): after "renders the repeat as `[Circular]`." add "A value whose getter throws renders as `[Unserializable]`."
- Create `.changeset/unserializable-value-replaces-only-itself.md`:

  ```md
  ---
  'logixlysia': patch
  ---

  A logged value that cannot be serialized, such as an object whose `toJSON` or getter throws, is now replaced by `"[Unserializable]"` in its own place. Before, without `autoRedact`, it replaced the whole JSON console line, the whole `context` of a transport record, or dropped the text console line, and after `mergeContext` it did so for every later line of the request. Values that serialize are written as before.
  ```

**Verify**: `bun run lint` → exit 0. `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main -- . | grep -i "$NAME"` → prints nothing.

Commit: `docs(output): say that only the failing value is replaced` (docs and changeset). If `bun run lint` asks for the changeset in the first commit, move it there instead.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- `__tests__/utils/json.test.ts`: tests 1-6 (getter, `toJSON`, depth and arrays, inside `Map`/`Set`, `toJSON` called as JSON does, top-level failure unchanged).
- `__tests__/plugin/json-console.test.ts`: tests 9-10 (the line, and the access line after `mergeContext`).
- `__tests__/testing/memory-transport.test.ts`: test 11 (a transport record keeps its other context fields).
- `__tests__/plugin/never-throws.test.ts`: test 8 (text line kept) and test 7 (a real format failure is still reported as `sink: 'format'`).
- `shared.test.ts` and `sentry.test.ts`: the pinned whole-value expectations become per-value.
- The rest of the package suite proves plain values are written as before (the JSON line tests in `json-console.test.ts` compare exact lines).

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "readChildren" packages/logixlysia/src/utils/json.ts` prints at least 2 lines
- [ ] `grep -n "Object.entries(obj)" packages/logixlysia/src/logger/create-logger.ts` prints nothing
- [ ] `cd packages/logixlysia && bun test` reports 0 fail
- [ ] `.changeset/unserializable-value-replaces-only-itself.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- After Step 3, any test outside the Step 1 list fails. In particular a JSON line test in `json-console.test.ts`, a `[Circular]` or `[Depth]` test in `json.test.ts`, or a redaction test: the copy must not change plain output.
- `__tests__/utils/json.test.ts` "bounds the depth and stays fast on deep input" fails or slows past its own limit: the copy costs more than it should, report the timing.
- Test 5 shows `stringifyForLog` and `JSON.stringify` disagree for a `toJSON` value.
- The fix appears to need a change in `redact.ts`, `snapshotMeta`, `testing.ts` or `json-line.ts`.

## Maintenance notes

- The replacer now returns a shallow copy of each non-plain object, built through `readChild`. Anything new that `toJsonShape` learns to convert goes through the same copy, so a failure in it also stays local.
- The fast path is untouched: plain data never reaches the copy. A reviewer should check that no new allocation happens on the fast path and that test 5 matches native JSON.
- The text tree expands an object that has a `toJSON` instead of printing what `toJSON` returns. That is older behaviour, left for its own change.
