# Plan 354: The lockfile takes the advisory fixes that need no major upgrade

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- package.json bun.lock`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: dependencies · **Depends on**: none
- **Branch**: `improve/p21-354-lockfile-takes-the-new-advisory-fixes`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

`bun audit` lists 37 advisories on `e0fb511`, one critical: Vite 8.3.5 (GHSA-p4f5-76q4-ffq7, fixed in 8.3.7, published 2026-12-16), which runs code from the network on an exposed dev server. It comes in through the docs site and the bench. What npm users install is clean (`bun audit --production` in `packages/logixlysia`). Eleven entries go away by refreshing the lockfile inside the declared ranges, four more by overriding an exact pin within the same major.

## Scope

In: `bun.lock`, the root `package.json` (an `overrides` field). Out: every `packages/logixlysia` dependency range, any major upgrade, source code. No changeset.

## Steps

1. Record `bun audit` (Bun 1.4.5 is installed) before the change.
2. Refresh only these, inside their ranges: `vite` (8.3.7 or later), `@hono/node-server` (2.1.6+), `@vercel/nft` (1.11.23+, brings fixed glob and minimatch), `tar` (7.5.24+), `semver` 6 (6.3.2+), `@vercel/functions` (3.13.0+). Check each with `npm view` before choosing a version. Do not run a blanket `bun update`.
3. Add root `overrides` for exact pins that upstream has not moved: `ws` `^8.23.0`; `path-to-regexp` 6.3.0 under `@vercel/routing-utils` only; `postcss-selector-parser` 6.1.6+ under `@tailwindcss/typography` only; `semver` 7.8.6 under the three `@remotion/*` packages only. A top-level `path-to-regexp` or `semver` override would force other majors, so it is not allowed.
4. The repo pins Bun 1.3.14 and CI installs with it. Run `bunx bun@1.3.14 install --frozen-lockfile` in a clean copy of the worktree and confirm it exits 0 and resolves the overridden versions. If 1.3.14 does not honour a nested override, drop that override, keep the rest and say so.
5. Check the lockfile: `bun.lock` must keep its `libc` fields (compare `grep -c libc bun.lock` with `origin/main`) and the workspace versions (`bun scripts/sync-lockfile-versions.ts --check`). Read the diff; every changed package must trace to step 2 or 3.
6. Prove the consumers work: `bun run check`, `bunx turbo run build --filter=docs`, and the video package's typecheck if it has one. Record `bun audit` after. 22 entries or fewer are expected, none critical.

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
