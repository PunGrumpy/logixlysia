# Plan 275: `defineErrors` takes a catalog-wide `link` and per-entry `meta`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 718e1c9..HEAD -- packages/logixlysia/src/errors.ts packages/logixlysia/src/index.ts packages/logixlysia/__tests__/errors/define-errors.test.ts packages/logixlysia/__tests__/types/define-errors.test.ts apps/docs/content/api-reference.mdx skills/logixlysia/SKILL.md` Anything that does not match the excerpts below is a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: plans/249-define-errors-declares-each-failure-once.md (landed)
- **Category**: direction
- **Planned at**: commit `718e1c9`, 2026-12-11

## Why this matters

`defineErrors` (plan 249) declares each failure once, but every entry must still repeat its docs URL, and there is nowhere to put data that only the server's own code needs, such as "this failure is retryable" or "page the billing team". Users end up keeping a parallel `Record<code, …>` next to the catalog, which drifts. The reference library's error catalog takes a catalog-level `link` and per-entry `meta` for exactly this. After this plan a catalog can set `link` once, and an entry can carry `meta` that code reads from `errors.X.meta` or `error.meta`, typed from the definition, and that never reaches a log line or a response.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/errors.ts` — `HttpError`, `defineErrors`, `listErrors`.
  - `ErrorDefinition` (`src/errors.ts:163-172`) has `fix`, `link`, `message`, `status`, `why`; no `meta`.
  - `DEFINITION_FIELDS` (`src/errors.ts:215-219`) is the allow-list; `checkDefinition` rejects any other field with `unknown field '<name>'`.
  - `createFactory` (`src/errors.ts:290-317`) builds `new HttpError(status, text, { cause, code, fix, internal, link, why })` and defines `code`, `is`, `status` on the factory.
  - `defineErrors` options are `{ prefix?: Prefix }` (`src/errors.ts:337`).
  - `HttpError.toJSON()` (`src/errors.ts:149-158`) lists its six fields explicitly, so an extra own property is never in the response.
- `src/utils/error.ts` — `normalizeLoggedError` copies only `STRUCTURED_ERROR_KEYS` (`code, fix, internal, link, message, name, status, why`, `src/utils/error.ts:229-238`) from an error into the log record, so `meta` is not logged by that path either way.
- `src/index.ts:1284-1292` re-exports the error types by name.
- Tests: `__tests__/errors/define-errors.test.ts` (runtime, includes a full Elysia round trip with a capturing transport), `__tests__/types/define-errors.test.ts` (`@ts-expect-error` checks).

## Decisions

- **String `link` is used as-is** for every entry without its own `link`: one page that lists every error (what `listErrors` builds). No joining rules (slash, `#`, case) to guess. A function `({ code, key }) => string` covers per-entry URLs. An entry's own `link` always wins. The link is resolved once, at `defineErrors` time, so `listErrors` shows it too.
- **`meta` lives on catalog errors only, not on `HttpError`/`HttpErrorInit`.** `meta` is declared once per entry; no call site sets it per throw, so adding it to `HttpErrorInit` would widen the public constructor for no caller. The factory defines `meta` on the built error as a non-enumerable property (like `internal`), so no own-key serializer (a transport, `console.log`, Sentry extras) carries it.
- **Typing**: `ErrorFactory<D, C, M = unknown>` gains a third parameter `M`; `ErrorCatalog` passes `ErrorMeta<T[K]>` (`D extends { meta: infer M } ? M : undefined`). Putting the conditional in `M` instead of computing it from `D` inside `ErrorFactory` keeps a specific factory assignable to `ErrorFactory` (what `listErrors` takes); a conditional over `D` made TypeScript measure `D` as invariant. New exported types: `CatalogError<M>` (the factory's return type) and `ErrorCatalogLink`.
- `is` still narrows to `HttpError`, not `CatalogError`: an `HttpError` built by hand with the same `code` passes `is` but has no `meta`.

## Commands you will need

| Purpose | Command (from `packages/logixlysia/`) | Expected |
| --- | --- | --- |
| Focused tests | `bun test __tests__/errors __tests__/types` | 0 fail |
| Typecheck | `npx tsc --noEmit -p .` | no output |
| API snapshots | `bun run build && bun test __tests__/api --update-snapshots` | only `CatalogError`, `ErrorCatalogLink` added |
| Everything (repo root) | `bun run check` | exit 0 |

## Scope

**In scope**: `src/errors.ts`, `src/index.ts`, the two `define-errors.test.ts` files, `__tests__/api/__snapshots__/declarations.test.ts.snap`, `.changeset/define-errors-catalog-link-and-meta.md` (minor), `apps/docs/content/api-reference.mdx` (`defineErrors` section), `skills/logixlysia/SKILL.md` (defineErrors paragraph).

**Out of scope**: `HttpError`'s constructor and `toJSON`; `src/utils/error.ts`; `listErrors` output shape (no `meta` in it).

## Steps

1. `ErrorDefinition` gains `meta?: Readonly<Record<string, unknown>>`; add `'meta'` to `DEFINITION_FIELDS`; `checkDefinition` fails `meta must be an object, got <type>` for a non-object (null, array, primitive).
2. Add `ErrorMeta`, `CatalogError<M = unknown>`, `ErrorCatalogLink`; give `ErrorFactory` the `M` parameter, `meta: M`, and return type `CatalogError<M>`; `ErrorCatalog` passes `ErrorMeta<T[K]>`. Export the two new types from `src/index.ts`.
3. `createFactory` defines non-enumerable `meta` on each built error and enumerable `meta` on the factory.
4. `defineErrors(definitions, { link, prefix })`: reject a `link` that is not a string or function (`link must be a string or a function, got <type>`); for each entry with no own `link`, resolve the catalog link (function result must be a string, else `TypeError` naming the entry key) before `createFactory`.
5. Tests, snapshots, changeset, docs.

**Verify**: focused tests 0 fail; the seven new runtime tests fail when `src/errors.ts` is swapped for the `718e1c9` version.

## Test plan

In `__tests__/errors/define-errors.test.ts`: catalog link string (entry's own link wins, `listErrors` shows the resolved link); catalog link function (gets `code` with prefix and `key`, called only for entries without a link); `meta` on factory and error, absent from `toJSON()`, `JSON.stringify(error)`, `listErrors`, the HTTP response body and every transport record of a real Elysia request; an entry without `meta` has `undefined`; rejections for bad `meta`, bad `link`, and a link function returning non-string. In `__tests__/types/define-errors.test.ts`: `Errors.BUSY().meta.retryable` and `Errors.BUSY.meta.retryable` are typed `true`, `Errors.GONE().meta` is `undefined`, `meta` is read-only, a primitive `meta` and a link function returning a number do not compile.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] New tests pass; the runtime ones fail against `718e1c9`'s `src/errors.ts`
- [ ] Snapshot diff only adds `CatalogError` and `ErrorCatalogLink`
- [ ] `git diff --stat origin/main...HEAD` lists only the in-scope files

## STOP conditions

- `HttpError.toJSON()` or `normalizeLoggedError` no longer lists its fields explicitly (then `meta` could leak, and the design needs revisiting).
- Making `ErrorFactory` carry `meta` breaks `listErrors(catalog)` typing in a way a third type parameter does not fix.

## Maintenance notes

- If `HttpError` ever gains a public `meta`, move this property there and keep it out of `toJSON()` and `STRUCTURED_ERROR_KEYS`.
- `meta` is shared by reference between the factory and every error it builds; it is typed read-only but not frozen.
