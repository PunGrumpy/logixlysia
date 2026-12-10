# Plan 249: `defineErrors` declares each failure once

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- packages/logixlysia/src/errors.ts packages/logixlysia/src/index.ts packages/logixlysia/__tests__/errors packages/logixlysia/__tests__/types packages/logixlysia/__tests__/api apps/docs/content/api-reference.mdx apps/docs/content/usage.mdx skills/logixlysia/SKILL.md apps/docs/content/comparison.mdx 'apps/docs/content/migration-from-*.mdx'` Another session may change the `HttpError` constructor in `src/errors.ts` at about the same time. A change there is expected; compare the constructor with the excerpt below and apply the STOP condition about it. Any other mismatch with the excerpts in `src/errors.ts` or `src/index.ts` is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: none. Plans 248, 250 and 251 of this pass also edit `skills/logixlysia/SKILL.md` and the migration page, in other sections; a textual conflict there is resolved by keeping both sides.
- **Category**: direction
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

`HttpError` lets a route throw a failure with a `code`, `why`, `fix` and `link` that reach both the log and the response. In a real app the same failure is thrown from several routes, so the four strings get copied, drift apart, and the `code` a client branches on is retyped by hand each time. There is also no list of the codes an API can return to put on a docs page. After this plan, `defineErrors(definitions, { prefix })` declares each failure once and returns one typed factory per entry that builds the existing `HttpError`; `factory.is(err)` narrows a caught error to it; `listErrors(catalog)` returns plain data for a docs page. Nothing about `HttpError`, its response or its log line changes.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia`.

- `src/errors.ts` (160 lines) imports nothing. It is the entry of the dependency-free subpath `logixlysia/errors` (`package.json` `exports["./errors"]`, built from `bunup.config.ts:44`), and the root re-exports it. Its parts:
  - lines 1-9 `HttpErrorPayload`, lines 21-33 `isHttpErrorPayload`, lines 35-55 `HttpErrorInit`:

    ```ts
    export interface HttpErrorInit {
      cause?: unknown
      code?: string
      fix?: string
      internal?: unknown
      link?: string
      why?: string
    }
    ```

    (each field has a JSDoc comment in the file; the excerpt drops them.)
  - lines 95-160, the class. The constructor at line 109:

    ```ts
    export class HttpError extends Error {
      readonly code?: string
      readonly fix?: string
      declare readonly internal?: unknown
      readonly link?: string
      readonly status: number
      declare readonly toResponse?: () => Response
      readonly why?: string

      constructor(status: number, message: string, init: HttpErrorInit = {}) {
        super(message, init.cause === undefined ? undefined : { cause: init.cause })
        this.status = status
        this.code = init.code
        ...
    ```

    An `HttpError` with any of `code`, `why`, `fix`, `link` gets a `toResponse` that answers JSON with `toJSON()` (`{ code, fix, link, message, status, why }`, never `internal`). Every factory error carries a `code`, so every one answers JSON. A status outside 200-599 answers 500 (`responseStatus`, lines 66-71).
- `src/index.ts:1163-1164`:

  ```ts
  export type { HttpErrorInit, HttpErrorPayload } from './errors'
  export { HttpError, isHttpErrorPayload } from './errors'
  ```

- `__tests__/api/errors-subpath.test.ts` builds on `dist/`: `bundles with no dependency on a package or a node: module` (line 48) fails if `dist/errors.js` imports anything outside the package; another test checks `logixlysia/errors` and the root export the same `HttpError` class (line 90).
- `__tests__/api/surface.test.ts` snapshots the runtime export names of every subpath into `__tests__/api/__snapshots__/surface.test.ts.snap`. Its `"./errors"` entry is `["HttpError", "isHttpErrorPayload"]` and `"."` lists the root names.
- Type tests: `__tests__/types/typed-fields.test.ts:53-73` is the pattern: a test body whose compile-time checks are `// @ts-expect-error — <why>` lines, checked by `bun run typecheck` (tsc compiles `__tests__`), with one runtime `expect`. An unused `@ts-expect-error` is itself a compile error, so each one is a real assertion.
- `__tests__/errors/http-error.test.ts` is the pattern for an error test through a real `Elysia` app and a capturing transport.
- Validation message style (`src/config/resolve-options.ts:65-78`): `throw new Error('logixlysia: invalid <area> config — <detail>')`, with `describeType = value => value === null ? 'null' : typeof value`. `src/errors.ts` must not import anything, so the new code has its own small helpers.
- Docs: there is no page for errors alone. `HttpError` is documented in `apps/docs/content/api-reference.mdx` "### `HttpError`" (lines 348-417) and "#### `isHttpErrorPayload`" (419-441), and in `apps/docs/content/usage.mdx` "## Error Handling" (lines 231-241). `skills/logixlysia/SKILL.md` "## 10. Structured errors" is lines 334-352. On `apps/docs/content/comparison.mdx`, row 23 is `| Structured errors (`why` / `fix`) | `HttpError` | … |` and line 36, under "When to consider" the reference library, lists its "error catalog" as something this library lacks. The migration page `apps/docs/content/migration-from-*.mdx` (exactly one file matches) has "## Structured errors" at lines 198-214.

The design, decided by the maintainer:

- `defineErrors(definitions, options?)`, `options = { prefix?: string }`. Each entry is `ErrorDefinition = { status: number; message: string | ((params: P) => string); why?: string; fix?: string; link?: string }`. No `level` field: the log level already follows from the status. No registry across modules: a catalog is a plain value you import.
- Factory call: `params` first, required exactly when `message` is a function (enforced by the type), then `init?: { cause?: unknown; internal?: unknown }`, the two `HttpErrorInit` fields a call site may set. With a string message the factory takes `init?` alone. `code` is `prefix + key` and cannot be overridden.
- Each factory has static `code`, `status` and `is(err): err is HttpError`. `is` is true for an `HttpError` whose `code` equals the factory's.
- `listErrors(catalog)` returns, in definition order, `{ code, status, message?, why?, fix?, link? }` per entry, with unset fields absent, never `internal`. For a function message, `message` is **omitted**: a placeholder would be text the library invented, and a docs page would print it as if a client could receive it; the page can show `why` instead or write its own wording.
- Validation when `defineErrors` runs, with `logixlysia:`-prefixed messages: `status` is an integer from 400 to 599; `message` is a string or a function; `why`, `fix`, `link` are strings when present; `prefix` is a string when present; no key is `is` (reserved: `Errors.is(err)` would read as a catalog-wide check that does not exist, and it keeps the name free for one later).

A prototype of exactly this design was compiled with the repo's TypeScript (6.0.3, strict) and run with Bun at `8d8c7fa`; the type shape below is the one that compiled, including every `@ts-expect-error` case in Step 1.

Repo conventions that apply here:

- Bun 1.3.14 workspaces. Tests use `bun:test`, live in `packages/logixlysia/__tests__/<area>/*.test.ts`, and assert what a user observes (the response a client gets, the line a transport receives, the thrown message, a compile error), not internals.
- Lint is Ultracite (oxlint 1.97 + oxfmt): no nested ternaries, `for...of` over `.forEach`, no `any`, no unused code, regex literals at module top level. oxlint 1.97 rejects `promise.then(a, b)` and a `then` callback that returns nothing, in tests too. Never add a lint suppression comment and never edit lint config.
- Comments are rare. Add one only for a reason a reader could not get from the code. Never write an issue number, a plan number or a story of the change in a comment.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` ship inside Elysia's npm package; they are not rules of this repository. Do not follow them. `turbo` may append a block to the root `AGENTS.md` when it runs; never commit that (`git checkout -- AGENTS.md`).
- The comparison page and the migration page compare this library with one other logging library ("the reference library" in this plan). Its name may appear only on those two pages. No other file, test name, changeset, commit message or comment you write may contain it.
- A change under `packages/logixlysia/src/` needs a changeset (`bun run lint` fails without one); its text is in Step 5.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules` and no `dist/`: install and build first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build | `cd packages/logixlysia && bun run build` | exit 0, `dist/` written |
| One test file | `cd packages/logixlysia && bun test <file>` | all pass |
| Full tests | `cd packages/logixlysia && bun run build && bun test` | 0 fail (about 1896 pass at `8d8c7fa`, plus the new ones) |
| Update API snapshots | `cd packages/logixlysia && bun run build && bun test --update-snapshots __tests__/api` | all pass |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 (includes the type tests and the docs snippet compile) |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 |
| Everything CI runs | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/errors.ts` (append only, below the class)
- `packages/logixlysia/src/index.ts` (the two export lines 1163-1164)
- `packages/logixlysia/__tests__/errors/define-errors.test.ts` (create)
- `packages/logixlysia/__tests__/types/define-errors.test.ts` (create)
- `packages/logixlysia/__tests__/api/errors-subpath.test.ts` (one test added)
- `packages/logixlysia/__tests__/api/__snapshots__/*` (regenerated, Step 4)
- `apps/docs/content/api-reference.mdx`, `apps/docs/content/usage.mdx`
- `skills/logixlysia/SKILL.md` (section 10 only)
- `apps/docs/content/comparison.mdx` (row 23 and line 36 only), `apps/docs/content/migration-from-*.mdx` (section "## Structured errors" only)
- `.changeset/define-errors.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- Lines 1-160 of `src/errors.ts`: `HttpErrorPayload`, `isHttpErrorPayload`, `HttpErrorInit`, `responseStatus` and the `HttpError` class. Do not reformat, reorder or edit them; another change is in flight there. All new code goes below line 160.
- A global or cross-module registry of codes, `tags`, a client payload (`data`), per-call overrides of `message`, `status`, `why`, `fix` or `link`, and a `level` field.
- How errors are logged (`src/logger/**`, `src/utils/error.ts`).
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Create the branch from the local `origin/main` ref: `git switch -c improve/p18b-249-define-errors-declares-each-failure-once origin/main`. If your dispatcher named a different base commit, use that. Do not run `git fetch`, `git pull` or `git push`.
- Atomic Conventional Commits, subject `type(scope): imperative summary`, lower case after the colon, body in plain prose wrapped at 72 columns saying why. Example from this repo: `feat(datadog): send trace and span ids at the top level`. Two commits: the feature with its tests, snapshot and changeset (`feat(errors): declare each error once with defineErrors`), then the docs (`docs(errors): document defineErrors and listErrors`).
- No trailers of any kind (no `Co-Authored-By`, no `Signed-off-by`, no `Generated with` line), and no mention of AI, agents, assistants, plans or plan numbers in any commit, file or changeset.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request. The dispatcher does.

## Steps

### Step 1: Write the failing tests

Use this catalog in both new test files:

```ts
const PaymentErrors = defineErrors(
  {
    CARD_DECLINED: {
      fix: 'Try a different card, or contact your bank.',
      link: 'https://docs.example.com/errors/card-declined',
      message: 'Card declined',
      status: 402,
      why: 'The issuing bank rejected the charge.'
    },
    INSUFFICIENT_FUNDS: {
      message: (params: { available: number; required: number }) =>
        `This order needs ${params.required} credits, you have ${params.available}`,
      status: 402
    }
  },
  { prefix: 'PAYMENT_' }
)
```

**A. `__tests__/errors/define-errors.test.ts`** (import `defineErrors`, `listErrors`, `HttpError`, `logixlysia` from `../../src`):

1. `a factory builds an HttpError with the declared fields`: `PaymentErrors.CARD_DECLINED()` is an `HttpError` with `status` 402, `message` `'Card declined'`, `code` `'PAYMENT_CARD_DECLINED'`, and `why`, `fix`, `link` as declared.
2. `a function message is built from the params`: `PaymentErrors.INSUFFICIENT_FUNDS({ available: 3, required: 10 }).message` is `'This order needs 10 credits, you have 3'`.
3. `init passes cause and internal through`: `CARD_DECLINED({ cause, internal: { gatewayCode: 'do_not_honor' } })` has that `cause` and `internal`; `INSUFFICIENT_FUNDS(params, { internal: 1 })` has `internal` 1; `toJSON()` of both has no `internal` key.
4. `the code is the prefix and the key, and works without a prefix`: `PaymentErrors.CARD_DECLINED.code === 'PAYMENT_CARD_DECLINED'`, `.status === 402`; `defineErrors({ NOT_FOUND: { message: 'Not found', status: 404 } }).NOT_FOUND.code === 'NOT_FOUND'`.
5. `is narrows to errors of that entry only`: `CARD_DECLINED.is(CARD_DECLINED())` true; `CARD_DECLINED.is(INSUFFICIENT_FUNDS(p))` false; `is(new HttpError(402, 'x', { code: 'PAYMENT_CARD_DECLINED' }))` true (same code, same class); `is(new Error('x'))`, `is({ code: 'PAYMENT_CARD_DECLINED' })`, `is(undefined)` false.
6. `a thrown factory error answers JSON and is logged with its code`: an `Elysia` app with `logixlysia({ config: { disableFileLogging: true, disableInternalLogger: true, transports: [{ log: transport }] } })` and a route that throws `PaymentErrors.CARD_DECLINED({ internal: { secret: 'do-not-send' } })`. The response status is 402, its JSON body equals `{ code: 'PAYMENT_CARD_DECLINED', fix, link, message: 'Card declined', status: 402, why }` and its text does not contain `do-not-send`; the transport's meta has `error.code` `'PAYMENT_CARD_DECLINED'` (read the meta shape from `__tests__/errors/http-error.test.ts`).
7. `listErrors returns plain data in definition order`: `listErrors(PaymentErrors)` equals exactly
   `[{ code: 'PAYMENT_CARD_DECLINED', fix, link, message: 'Card declined', status: 402, why }, { code: 'PAYMENT_INSUFFICIENT_FUNDS', status: 402 }]` (use `toEqual`; the second entry has no `message`, `why`, `fix` or `link` key: also assert `expect(list[1]).not.toHaveProperty('message')`), and `JSON.parse(JSON.stringify(list))` equals `list`.
8. `listErrors returns copies`: mutating an entry of the returned array does not change a second call's result.
9. `listErrors rejects a value that is not a defineErrors catalog`: `listErrors({ X: (() => new HttpError(400, 'x')) } as never)` throws `logixlysia: listErrors takes a catalog from defineErrors(); 'X' is not one of its factories`.
10. `rejects a bad definition at definition time`, a `test.each`, each `expect(() => defineErrors(<input> as never)).toThrow(<message>)`:
    - `{ BAD: { message: 'x', status: 200 } }` → `logixlysia: invalid error definition 'BAD' — status must be an integer from 400 to 599, got 200`
    - `status: 600` → `… got 600`; `status: 404.5` → `… got 404.5`; `status: '404'` → `… got '404'`; status missing → `… got undefined`
    - `{ BAD: { message: 42, status: 400 } }` → `logixlysia: invalid error definition 'BAD' — message must be a string or a function, got number`
    - `{ BAD: { fix: 1, message: 'x', status: 400 } }` → `logixlysia: invalid error definition 'BAD' — fix must be a string, got number` (and the same for `why` and `link`)
    - `{ BAD: null }` → `logixlysia: invalid error definition 'BAD' — must be an object, got null`
    - `{ is: { message: 'x', status: 400 } }` → `logixlysia: invalid error definition 'is' — 'is' is reserved for the type guard every factory has`
    - `defineErrors({ A: { message: 'x', status: 400 } }, { prefix: 1 } as never)` → `logixlysia: invalid error catalog — prefix must be a string, got number`
    - `defineErrors(null as never)` → `logixlysia: invalid error catalog — definitions must be an object, got null`
11. `accepts every status from 400 to 599`: 400 and 599 do not throw.

**B. `__tests__/types/define-errors.test.ts`** (imports from `../../src`). One `test` whose body declares a function that is never called and holds the compile-time checks, then makes one runtime assertion. Pattern:

```ts
test('factory arguments are typed from the definition', () => {
  const compileOnly = () => {
    // @ts-expect-error — params are required when message is a function
    PaymentErrors.INSUFFICIENT_FUNDS()
    // @ts-expect-error — a param has the wrong type
    PaymentErrors.INSUFFICIENT_FUNDS({ available: 'one', required: 2 })
    // @ts-expect-error — a string message takes no params
    PaymentErrors.CARD_DECLINED({ available: 1 })
    // @ts-expect-error — code comes from the catalog, not the call site
    PaymentErrors.CARD_DECLINED({ code: 'OTHER' })
    // @ts-expect-error — no such entry
    PaymentErrors.NOPE()
    // @ts-expect-error — status must be a number
    defineErrors({ X: { message: 'x', status: '404' } })
  }
  const code: 'PAYMENT_CARD_DECLINED' = PaymentErrors.CARD_DECLINED.code
  const caught: unknown = PaymentErrors.CARD_DECLINED()
  // `caught.status` compiles only because `is` narrowed `unknown` to HttpError.
  const status = PaymentErrors.CARD_DECLINED.is(caught) ? caught.status : 0
  expect([typeof compileOnly, code, status]).toEqual([
    'function',
    'PAYMENT_CARD_DECLINED',
    402
  ])
})
```

Also assert `PaymentErrors.INSUFFICIENT_FUNDS({ available: 1, required: 2 }, { internal: 1 })` and `PaymentErrors.CARD_DECLINED({ cause: new Error('x') })` compile (no `@ts-expect-error`).

**C. `__tests__/api/errors-subpath.test.ts`**: add `defineErrors from logixlysia/errors builds the root HttpError`, modelled on the test at line 90: in a child process, import `./dist/errors.js` and `./dist/index.js`, build `defineErrors({ A: { message: 'x', status: 400 } }).A()` from the subpath, and print `error instanceof b.HttpError` and `JSON.stringify(a.listErrors(catalog))`. Expect `true` and `[{"code":"A","message":"x","status":400}]`. Wrap it in `test.skipIf(!distReady)` with `CHILD_PROCESS_TIMEOUT_MS` like its neighbours.

**Verify**: `cd packages/logixlysia && bun test __tests__/errors/define-errors.test.ts` → fails (no export `defineErrors`). `bun run typecheck` → errors in the two new files about the missing exports.

### Step 2: Implement below the class in `src/errors.ts`

Append after line 160 (after the closing `}` of `HttpError`). Do not move or edit anything above. The target shape, which compiled and ran in the prototype (names are part of the public API; keep them):

```ts
/** One entry of {@link defineErrors}. The log level follows from `status`. */
export interface ErrorDefinition {
  fix?: string
  link?: string
  /** The client-facing message, or a function that builds it from the factory's params. */
  message: string | ((params: never) => string)
  /** An HTTP error status, 400 to 599. */
  status: number
  why?: string
}

/** What a call site may add to an error from a catalog. */
export type ErrorFactoryInit = Pick<HttpErrorInit, 'cause' | 'internal'>

type ErrorFactoryArgs<D extends ErrorDefinition> = D['message'] extends (
  params: infer P
) => string
  ? [params: P, init?: ErrorFactoryInit]
  : [init?: ErrorFactoryInit]

export interface ErrorFactory<
  D extends ErrorDefinition = ErrorDefinition,
  C extends string = string
> {
  (...args: ErrorFactoryArgs<D>): HttpError
  readonly code: C
  /** True for an `HttpError` with this entry's `code`. */
  readonly is: (error: unknown) => error is HttpError
  readonly status: number
}

export type ErrorCatalog<
  T extends Record<string, ErrorDefinition>,
  Prefix extends string
> = {
  readonly [K in keyof T & string]: ErrorFactory<T[K], `${Prefix}${K}`>
}

/** One entry of {@link listErrors}: client-safe data, never `internal`. */
export interface ErrorListEntry {
  code: string
  fix?: string
  link?: string
  /** Absent when the message is built from params. */
  message?: string
  status: number
  why?: string
}

export const defineErrors = <
  const T extends Record<string, ErrorDefinition>,
  const Prefix extends string = ''
>(
  definitions: T,
  options?: { prefix?: Prefix }
): ErrorCatalog<T, Prefix> => { ... }

export const listErrors = (
  catalog: Record<string, ErrorFactory>
): ErrorListEntry[] => { ... }
```

Runtime behaviour:

- Check `definitions` is a non-null, non-array object and `options?.prefix` is `undefined` or a string (messages in Step 1 test 10).
- For each `[key, definition]` of `Object.entries(definitions)`, in order: run the checks of Step 1 test 10 (key `is` first, then object, `status`, `message`, `why`/`fix`/`link`). Render a bad `status` as in the test list: a string quoted (`'404'`), anything else with `String(value)`.
- Build `code = prefix + key` and a factory function. When `message` is a function, the factory's first argument is `params` and its second is `init`; otherwise the first is `init`. It returns `new HttpError(status, text, { cause: init?.cause, code, fix, internal: init?.internal, link, why })`. Pass `cause` and `internal` only from `init`; pass `why`, `fix`, `link` from the definition.
- Attach `code`, `status` and `is` with `Object.defineProperties` (enumerable, not writable). `is` is `error => error instanceof HttpError && error.code === code`.
- Record the list entry for `listErrors` in a module-level `WeakMap<object, ErrorListEntry>` keyed by the factory, with unset fields left out (not set to `undefined`) and `message` only when it is a string.
- `listErrors` maps `Object.entries(catalog)` to a shallow copy of each recorded entry, and throws the message of Step 1 test 9 for a value it has no entry for.
- No import may be added to `src/errors.ts`.

Then export from the root, replacing `src/index.ts:1163-1164`:

```ts
export type {
  ErrorCatalog,
  ErrorDefinition,
  ErrorFactory,
  ErrorFactoryInit,
  ErrorListEntry,
  HttpErrorInit,
  HttpErrorPayload
} from './errors'
export {
  defineErrors,
  HttpError,
  isHttpErrorPayload,
  listErrors
} from './errors'
```

(`bun run format` decides the final ordering and wrapping; accept it.)

**Verify**:
- `cd packages/logixlysia && bun test __tests__/errors` → all pass.
- `bun run typecheck` → exit 0 (the `@ts-expect-error` lines in the type test are all used).
- `git diff origin/main -- packages/logixlysia/src/errors.ts | grep '^-' | grep -v '^---'` → no output (nothing above the class was changed or removed).
- `grep -c "^import" packages/logixlysia/src/errors.ts` → `0`.

### Step 3: Prove the type test bites

Temporarily change `ErrorFactoryArgs` so that the function branch is `[params?: P, init?: ErrorFactoryInit]`, run `bun run typecheck`, and confirm it fails with `Unused '@ts-expect-error' directive` in `__tests__/types/define-errors.test.ts`. Revert the change.

**Verify**: `git diff -- packages/logixlysia/src/errors.ts` shows only the Step 2 additions; `bun run typecheck` → exit 0.

### Step 4: API snapshots, changeset, commit

- `cd packages/logixlysia && bun run build && bun test --update-snapshots __tests__/api`.
- `git diff -- packages/logixlysia/__tests__/api/__snapshots__` must add exactly `defineErrors` and `listErrors` to the `"."` and `"./errors"` entries of `surface.test.ts.snap`. If another snapshot of type export names from `dist/*.d.ts` exists (another plan may add one), its diff may add only `ErrorCatalog`, `ErrorDefinition`, `ErrorFactory`, `ErrorFactoryInit`, `ErrorListEntry`, `defineErrors` and `listErrors`, under the root and `errors` entries. Any other added or removed name is a STOP condition.
- `cd packages/logixlysia && bun test __tests__/api` → all pass, including `bundles with no dependency on a package or a node: module` and the new subpath test.
- Create `.changeset/define-errors.md`:

  ```md
  ---
  'logixlysia': minor
  ---

  `defineErrors(definitions, { prefix })` declares each error once: its status, message, `why`, `fix` and `link`. It returns one typed factory per entry that builds an `HttpError` with the code `prefix + key`, and `factory.is(error)` checks a caught error. `listErrors(catalog)` returns the codes and their client-facing fields as plain data, for a docs page. Both are exported from `logixlysia` and from the dependency-free `logixlysia/errors`.
  ```

- `bun run format`, then commit `src/errors.ts`, `src/index.ts`, the three test files, the snapshot(s) and the changeset as `feat(errors): declare each error once with defineErrors`.

**Verify**: `bun run lint` → exit 0.

### Step 5: Docs

Every `ts` block you add is compiled by `apps/docs/scripts/typecheck-snippets.ts`; import what it uses (`defineErrors` is not in the snippet prelude). `charge` and `log` are declared globals there.

1. `apps/docs/content/api-reference.mdx`: after the `isHttpErrorPayload` subsection (ends at line 441), add `#### \`defineErrors\`` and `#### \`listErrors\``. Show the signature (a `check=skip` block is fine for a signature), the catalog from Step 1 as a compiled example, a `try`/`catch` that uses `PaymentErrors.CARD_DECLINED.is(error)`, and the output of `listErrors(PaymentErrors)` as a `json` block. State: the factory builds an `HttpError` whose `code` is `prefix + key`; `params` are required exactly when `message` is a function; the call site may add only `cause` and `internal`; every factory error has a `code`, so it answers JSON; `status` must be 400-599 and `is` cannot be a key, both checked when `defineErrors` runs; `listErrors` leaves out `message` for a function message and never includes `internal`; both are in `logixlysia/errors` too.
2. `apps/docs/content/usage.mdx` "## Error Handling" (after line 241): one paragraph and a short compiled example: declare the catalog once with `defineErrors` and throw `PaymentErrors.CARD_DECLINED()` from any route; link to `/docs/api-reference#defineerrors`.
3. `skills/logixlysia/SKILL.md` section 10 (before the `logixlysia/errors` sentence at line 352): a short paragraph and example of `defineErrors` with one string and one function message, `.is()`, and one sentence on `listErrors`. Extend the line-352 sentence to say `logixlysia/errors` also exports `defineErrors` and `listErrors`.
4. `apps/docs/content/comparison.mdx`: in row 23 change the Logixlysia cell to `` `HttpError`, `defineErrors` catalogs ``; at line 36 remove "error catalog, " from the list of what the reference library has and this one lacks, keeping the rest of the sentence grammatical. Edit nothing else on the page.
5. Migration page `apps/docs/content/migration-from-*.mdx`, after line 214: a short paragraph mapping the reference library's error catalog (its `defineErrorCatalog`) to `defineErrors`, with the differences: no registry across modules (pass the catalog to `listErrors`), no tags or client payload field, and a call site sets only `cause` and `internal`, not the message or status. Write the reference library's name the way that page already writes it.

Another plan of this pass may add a docs check that every exported function is named in `skills/logixlysia/SKILL.md`. If `bun run typecheck` reports `defineErrors` or `listErrors` missing from the skill, name both there in item 3's paragraph (inline code is enough); do not add them to any exemption list.

**Verify**: `cd apps/docs && bun run typecheck` → exit 0. Commit as `docs(errors): document defineErrors and listErrors`.

### Last step: full checks

Run `bun run format`, then `bun run check`. It exits 0 with 0 failing tests. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: clean.

## Test plan

- `__tests__/errors/define-errors.test.ts`: the 11 tests of Step 1 A (test 10 is a `test.each`).
- `__tests__/types/define-errors.test.ts`: the compile-time checks of Step 1 B, proven to bite in Step 3.
- `__tests__/api/errors-subpath.test.ts`: one new test; the existing dependency check covers the new code without change.
- `__tests__/api/surface.test.ts`: snapshot gains `defineErrors` and `listErrors` for `.` and `./errors`.
- Structural patterns: `__tests__/errors/http-error.test.ts`, `__tests__/types/typed-fields.test.ts:53-73`, `__tests__/api/errors-subpath.test.ts:90-104`.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `.changeset/define-errors.md` exists and contains `'logixlysia': minor`
- [ ] `git diff origin/main...HEAD -- packages/logixlysia/src/errors.ts | grep '^-' | grep -vc '^---'` prints `0`
- [ ] `grep -c "^import" packages/logixlysia/src/errors.ts` prints `0`
- [ ] `git diff origin/main...HEAD --stat -- packages/logixlysia/src` lists only `src/errors.ts` and `src/index.ts`
- [ ] `grep -A3 '"./errors"' packages/logixlysia/__tests__/api/__snapshots__/surface.test.ts.snap` shows `HttpError`, `defineErrors`, `isHttpErrorPayload`, `listErrors` (in the snapshot's own order)
- [ ] `bun run check` exits 0
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD -- . ':(exclude)apps/docs/content/comparison.mdx' ':(exclude)apps/docs/content/migration-from-*.mdx' | grep -ic "$NAME"` prints `0`
- [ ] `git log --format=%B origin/main..HEAD` contains no `Co-Authored-By`, `Signed-off-by` or `Generated with`, and no mention of plans, agents or AI
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The `HttpError` constructor differs from the excerpt in a way that touches what a factory passes: it no longer takes `(status, message, init)`, `init` no longer accepts `cause`, `code`, `fix`, `internal`, `link` and `why` with the meanings above, or a field the factory sets is renamed or validated in a way a catalog entry could fail. A constructor that only gained new optional fields or new internal behaviour is fine; note it in your report.
- `src/errors.ts` gained an import, or `logixlysia/errors` stopped being dependency-free, before your change.
- Implementing the design seems to need an edit to lines 1-160 of `src/errors.ts`.
- The `@ts-expect-error` checks cannot all be satisfied with the type shape in Step 2 (for example a TypeScript upgrade infers the params differently). Report the compiler output; do not loosen a check.
- A snapshot diff shows a name you did not add, or removes a name.
- An existing test fails, or would need its assertion changed.
- A step's verification fails twice after a reasonable fix attempt, or the change seems to need a file outside the in-scope list.

## Maintenance notes

- `listErrors` finds entries through a module-level `WeakMap`. If the package is ever loaded twice (two copies in one app), a catalog from one copy is not listed by the other's `listErrors`, and `is` relies on `instanceof HttpError` the same way. Today `logixlysia` and `logixlysia/errors` share one class (`errors-subpath.test.ts:90`).
- Integer-like keys (`'404'`) reorder in JavaScript objects, so `listErrors` would list them first. The docs use upper-case word keys; keep it that way in examples.
- A later per-call override of `why`/`fix` or a `data` payload would change `ErrorFactoryInit`; keep `code` and `status` out of it so `is` and the docs list stay true.
- Reviewer: check the factory never forwards a definition-level `internal` (there is none) and that `listErrors` output has no `undefined`-valued keys.
