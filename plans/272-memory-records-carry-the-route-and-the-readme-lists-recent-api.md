# Plan 272: Memory records carry the matched route, and the README lists the 6.17.0 API

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat ea9b493..HEAD -- packages/logixlysia/src/testing.ts packages/logixlysia/__tests__/testing/memory-transport.test.ts packages/logixlysia/README.md apps/docs/content/features/testing.mdx skills/logixlysia/SKILL.md`

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none (builds on plan 254, already merged)
- **Category**: dx / docs
- **Planned at**: commit `ea9b493`, 2026-12-11

## Why this matters

Plan 254 added `request.route` (the pattern Elysia matched, such as `/users/:id`) to every record of a routed request. `MemoryRecord` from `logixlysia/testing` names `path` but not `route`, so a test that checks grouping by endpoint has to read `record.meta.request.route` and cast it. Separately, the package README's feature list stops before 6.17.0: it does not mention `log.fork()`, `log.discard()`, `defineErrors`, AI cost from a price table, or `request.route`, so a reader on npm does not learn they exist.

After this plan, `MemoryRecord.route` is `string | undefined`, filled the same way as `path`, and the README lists each of those five features with a link to its docs page.

## Current state

Paths under `src/` and `__tests__/` are relative to `packages/logixlysia/`.

- `src/testing.ts` — the in-memory transport. `MemoryRecord` (lines 29-52) has `method`, `path`, `requestId`, `status` and others; no `route`. `toMemoryRecord` (lines 118-142) reads `meta.request` as `requestInfo` and takes `const { method, url } = requestInfo`, then sets `path: typeof url === 'string' ? pathnameOf(url) : undefined`.
- `src/logger/emit.ts:195-200` — `writeRecord` puts the route on `precomputed.route`, which the sinks emit as `meta.request.route`, redacted by `redactPatterns` when `autoRedact` is on. So reading `requestInfo.route` gives the already-redacted value.
- `__tests__/testing/memory-transport.test.ts` — `buildApp` mounts `/orders/:id`, `/pay`, `/health`. The test `a record without request details leaves those fields undefined` lists every request field as `undefined`.
- `__tests__/api/__snapshots__/declarations.test.ts.snap` lists exported names only (`"MemoryRecord"`), so a new field does not change any snapshot.
- `apps/docs/content/features/testing.mdx:52-66` — the `## Record Fields` table. `README.md:104` — `memory.last() // { level, message, method, path, status, ... }`. `skills/logixlysia/SKILL.md` section 16 has the example but no field list.
- `README.md:108-122` — the `## ✨ Features` bullets, each `- **Name**: one sentence. [Docs](https://logixlysia.vercel.app/docs/<page>)`.
- Docs targets, each checked: `features/transports.mdx` `## Basic Transport` (states `request.route`), `features/filtering.mdx` `### Dropping one request's line`, `api-reference.mdx` `#### \`defineErrors\``, `integrations/ai.mdx` `## Cost`, `features/background-jobs.mdx` `## From a request`.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install` | exit 0 |
| Focused tests | `cd packages/logixlysia && bun test __tests__/testing/memory-transport.test.ts` | all pass |
| API snapshots | `cd packages/logixlysia && bun test __tests__/api --update-snapshots` | 0 fail, no snapshot diff |
| Everything | `bun run check` (repo root) | exit 0 |

## Scope

**In scope**:

- `packages/logixlysia/src/testing.ts`
- `packages/logixlysia/__tests__/testing/memory-transport.test.ts`
- `.changeset/memory-records-carry-the-route.md` (create, `minor`)
- `apps/docs/content/features/testing.mdx`, `skills/logixlysia/SKILL.md`, `packages/logixlysia/README.md`

**Out of scope**:

- How `request.route` is captured (`src/index.ts`, `src/context/route.ts`): plan 254 owns it.
- `describeRecord` in `src/testing.ts`: the `waitFor` timeout text keeps the concrete path, which is what a reader matches against.
- Claims about which Elysia 2 versions report static routes: rc.9 changed it, and a separate PR fixes those tests.

## Git workflow

- Branch `improve/p19-272-memory-records-carry-the-route-and-the-readme-lists-recent-api`.
- Commits: `feat(testing): give memory records the matched route` (source, tests, changeset); `docs(testing): list the route field of memory records`; `docs(readme): list fork, discard, defineErrors, AI cost and the matched route`.
- Do not push or open a PR.

## Steps

### Step 1: Add `route` to `MemoryRecord`

In `src/testing.ts`, add `route: string | undefined` after `requestId` with a one-line doc comment, destructure `route` from `requestInfo`, and set `route: typeof route === 'string' ? route : undefined`.

**Verify**: `bun test __tests__/testing/memory-transport.test.ts` passes.

### Step 2: Tests

In `memory-transport.test.ts` add: `carries the route pattern Elysia matched` (two requests to `/orders/42` and `/orders/43`; all four records have `route: '/orders/:id'`), and `has no route for a request that matched none` (`/missing` → `route: undefined`). Add `route: undefined` to the bare-record test.

**Verify**: with `src/testing.ts` reverted, three tests fail; restored, all pass.

### Step 3: Changeset, snapshots, docs

Write the `minor` changeset. Run the API snapshot update and confirm no diff. Add a `route` row after `path` in the testing.mdx table, `route` to the README comment and to both `/orders/42` examples (`route: '/orders/:id'`), and one sentence listing record fields after the SKILL section 16 example.

### Step 4: README feature list

Add bullets for Matched route, Discard, Error catalog, Background jobs (`runJob` and `log.fork()`), and AI cost, each beside the closest existing bullet, linking to the anchors in "Current state". Its own `docs(readme)` commit.

**Verify**: every linked file and heading exists (`grep -F` each heading in `apps/docs/content`).

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The two new tests fail on `ea9b493` and pass on the branch
- [ ] `git diff --stat origin/main...HEAD` lists only the in-scope files
- [ ] `grep -rn evlog` over the changed files returns nothing

## STOP conditions

- `meta.request.route` is not set on records at the drift-check head (plan 254 reverted).
- The API snapshot changes beyond the `MemoryRecord` field.
- A README link target heading is missing.

## Maintenance notes

- If a record ever gets a route outside `meta.request`, `toMemoryRecord` must read it from there too.
- Reviewers: check that the README bullets match the docs wording and that no Elysia 2 static-route claim was added.
