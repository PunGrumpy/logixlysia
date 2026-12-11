# Plan 277: Route tests expect a static route wherever Elysia reports one

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/__tests__/_helpers/elysia.ts packages/logixlysia/__tests__/plugin/record-route.test.ts apps/docs/content/usage.mdx skills/logixlysia/SKILL.md`. Any change is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

The CI job "Test on Elysia rc" installs whatever `npm view elysia@rc version` returns. On 2026-12-11 that is `2.0.0-rc.9`, and the job fails 8 tests on every branch, so every open PR is blocked. Plan 254 found that Elysia 2 reports no `route` for a static path such as `/health`. That held on `2.0.0-rc.7` and still holds on `next` (`2.0.0-beta.32`), but `2.0.0-rc.9` reports the static route. There is no `rc.8` on npm. The plugin passes on whatever Elysia gives it, so the bug is in the test helper. It decides what to expect from the Elysia major, not from what Elysia reports. The docs repeat the old limit.

## Current state

Paths that start with `__tests__/` are relative to `packages/logixlysia/`.

- `__tests__/_helpers/elysia.ts:24-29` decides on the major:

  ```ts
  /**
   * The `route` a static route's record carries. Elysia 2 reports the matched
   * route only for a path with a parameter or a wildcard.
   */
  export const staticRoute = (route: string): { route?: string } =>
    isElysia2 ? {} : { route }
  ```

- Callers: `__tests__/plugin/record-route.test.ts:99` and `:158`, `__tests__/plugin/json-console.test.ts:117`, `__tests__/output/file-format-json.test.ts:82`, `__tests__/plugin/record-own-fields.test.ts:11` and `__tests__/adapters/otlp.test.ts:731`. These are the 8 failing tests in the rc job's log.
- The plugin stores whatever non-empty string Elysia hands its `derive` and `onError` hooks (`src/context/route.ts:8-12`). It does not branch on the Elysia version or on whether a route is present, so `src/` needs no change.
- Probe (a plain Elysia app with a `derive` and an `onError` that record `route`; measured on this machine):

  | Elysia | `GET /health` | `GET /u/1` | `GET /nope` (404) | `POST /body`, bad JSON (onError) |
  | --- | --- | --- | --- | --- |
  | 1.4.32 (plan 254) | `/health` | `/u/:id` | none | `/body` |
  | 2.0.0-rc.7 | none | `/u/:id` | none | none |
  | 2.0.0-beta.32 | none | `/u/:id` | none | none |
  | 2.0.0-rc.9 | `/health` | `/u/:id` | none | `/body` |

- A WebSocket upgrade still has no route on rc.9. `record-route.test.ts:424` keeps `isElysia2 ? undefined : '/rooms/:room'` and passes on rc.9.
- Docs with the old limit: `apps/docs/content/usage.mdx:24` and `skills/logixlysia/SKILL.md:212`. `packages/logixlysia/CHANGELOG.md` records a release that already shipped, so it stays as it is.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install` | exit 0 |
| Focused tests | `cd packages/logixlysia && bun test __tests__/plugin/record-route.test.ts __tests__/adapters/otlp.test.ts __tests__/output/file-format-json.test.ts __tests__/plugin/record-own-fields.test.ts __tests__/plugin/json-console.test.ts` | 99 pass, 0 fail |
| Try an Elysia 2 build | `cd packages/logixlysia && bun add --dev elysia@<version> exact-mirror@^1.2.7` (the rc leg in `.github/workflows/validate.yml`) | installed. Restore with `git checkout -- packages/logixlysia/package.json bun.lock`, delete `packages/logixlysia/node_modules/{elysia,exact-mirror}`, then run `bun install` |
| Full check | `bun run check` | exit 0 |

## Scope

**In scope**: `__tests__/_helpers/elysia.ts`, the name of the static-route test in `__tests__/plugin/record-route.test.ts`, `apps/docs/content/usage.mdx`, `skills/logixlysia/SKILL.md`.

**Out of scope**: `src/` (no changeset), `CHANGELOG.md`, the WebSocket upgrade expectation, `package.json` and `bun.lock`. Elysia 2 is installed only to test.

## Steps

### Step 1: Ask Elysia whether it reports a static route

In `__tests__/_helpers/elysia.ts`, compute `reportsStaticRoute` once with top-level await (the file already uses it). Send `GET /probe` to a bare `new Elysia().get('/probe', ({ route }) => String(route))` and compare the body to `'/probe'`. `staticRoute` then returns `{ route }` when it is true and `{}` when it is false. Rename the test `'a static route is reported as written on Elysia 1.x'` to `'... where Elysia reports it'`.

**Verify**: run the focused tests on 1.4.32, rc.9 and beta.32. Each run gives 99 pass, 0 fail. With the old helper on rc.9 you get the same 8 failures as CI.

### Step 2: Docs

In `usage.mdx`, say that a WebSocket upgrade has no route on Elysia 2, and that a static route has none before `2.0.0-rc.9`. Make the same change in the skill sentence.

**Verify**: `grep -rn "parameter or a wildcard" skills apps/docs/content` matches only the new usage.mdx sentence, the one about versions before rc.9.

## Done criteria

- [ ] The focused tests pass on Elysia 1.4.32, 2.0.0-rc.9 and 2.0.0-beta.32
- [ ] `bun run check` exits 0
- [ ] `git diff --stat origin/main...HEAD` lists only the four in-scope files

## STOP conditions

- A 404 gets a `route` on any of the three versions, or a route holds a parameter value. That would be a plugin bug, and this plan does not cover it.
- An rc.9 failure that does not go through `staticRoute`.

## Maintenance notes

- The probe asks Elysia, so a later prerelease that changes this again needs no edit. If Elysia starts to report a route for a WebSocket upgrade, `record-route.test.ts:424` fails on purpose, and it needs the same treatment.
