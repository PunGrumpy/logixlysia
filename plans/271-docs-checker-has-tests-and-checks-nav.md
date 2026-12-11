# Plan 271: The repo's tooling scripts have tests, and the docs checker catches navigation drift

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat fbede9d..HEAD -- apps/docs/scripts apps/docs/package.json apps/docs/content/docs.json apps/docs/content/meta.ts apps/docs/content/features/meta.ts apps/docs/content/adapters/meta.ts apps/docs/content/integrations/meta.ts scripts/should-publish.ts scripts/sync-lockfile-versions.ts turbo.json` Plan 270 edits the root `package.json` `lint` script and `.github/CONTRIBUTING.md`; neither is in scope here. Anything else that does not match the excerpts below is a STOP condition.

## Status

- **Priority**: P3
- **Effort**: M
- **Risk**: LOW
- **Depends on**: none (runs beside plan 270; no shared file)
- **Category**: tests
- **Planned at**: commit `fbede9d`, 2026-12-11

## Why this matters

Three scripts guard the docs and the release, and none has a test. `apps/docs/scripts/check-exports-and-links.ts` (#815) re-implements Blume's heading slugs and CommonMark fence rules by hand; a wrong rule either fails `bun run check` on a good link or passes a broken one, and nothing pins the rules. `scripts/should-publish.ts` decides whether CI publishes to npm (a wrong answer publishes twice or never), and `scripts/sync-lockfile-versions.ts` rewrites `bun.lock`. Separately, the docs have two navigation sources that nothing compares: Blume orders the site with `content/**/meta.ts`, Mintlify (the "Ask AI" mirror) with `content/docs.json`. They have already drifted: #612 moved `usage` to second place in `meta.ts` and left `docs.json` with it seventh. After this plan each script's behavior is pinned by tests that run in `bun run check`, and the docs checker fails when a nav entry has no page, a page is in no nav, or the two navs list pages in a different order.

## Current state

- `apps/docs/scripts/check-exports-and-links.ts` — one top-level-await script; runs as the last step of the docs `typecheck` script (`apps/docs/package.json`: `"typecheck": "tsc --noEmit && bun scripts/typecheck-snippets.ts && bun scripts/check-exports-and-links.ts"`). Nothing is exported, so nothing can be imported in a test without running the whole check. The link helpers are pure: `fenceOf`/`closes`/`linesOutsideFences` (lines 162-190), `slug`/`headingIds` (192-223), `markdownLinks`/`astroLinks` (225-244), `resolvePage` (274-285) and the broken-link loop (287-300).
- `apps/docs/content/docs.json` — Mintlify config; `navigation.groups[].pages` lists `introduction, comparison, migration-from-evlog, examples, faq, contributing, usage, configuration, api-reference`, then the `features/`, `adapters/`, `integrations/` pages.
- `apps/docs/content/meta.ts` — `defineMeta({ pages: ['introduction', 'usage', 'comparison', ..., 'api-reference', 'features', 'adapters', 'integrations'] })`; each folder has its own `meta.ts` with `pages` by slug. `defineMeta` is an identity helper (`node_modules/blume/dist/types/core/define-meta.d.ts`), so `(await import(file)).default` is the meta object (or a factory that returns it). Blume ranks listed children by `pages` and still shows unlisted ones (`node_modules/blume/src/core/navigation.ts:417`); it warns on an entry with no child (`src/core/meta-diagnostics.ts`, `BLUME_META_UNKNOWN_PAGE`).
- `scripts/should-publish.ts` — reads `packages/logixlysia/package.json` (relative to cwd) unless `RELEASE_CHECK_VERSION` is set, asks `https://registry.npmjs.org/logixlysia/<version>` (200 on npm, 404 not, anything else throws), runs `git ls-remote --exit-code --tags origin refs/tags/logixlysia@<version>` (exit 2 means no tag), prints `<tag>: on npm X, tag on origin Y, publish Z` and appends `publish=…\nversion=…\non_npm=…\n` to `$GITHUB_OUTPUT`. `release.yml:82` runs it.
- `scripts/sync-lockfile-versions.ts` — rewrites each `"<dir>": { "name": …, "version": "<v>",` workspace entry in `bun.lock` (relative to cwd) to the version in `<dir>/package.json`; `--check` exits 1 instead of writing; throws when no entry matches.
- Tests: only `packages/logixlysia` has a `test` script. `turbo.json` `test` depends on `build`; `docs#typecheck` already reads files outside `apps/docs` through `$TURBO_ROOT$` inputs, so the docs workspace is where repo-tooling checks run.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install` | exit 0 |
| Tooling tests | `cd apps/docs && bun run test` | all pass |
| Docs checker | `cd apps/docs && bun scripts/check-exports-and-links.ts` | exit 0, `nav:` line with 0 problems |
| Everything | `bun run check` | exit 0 |

## Scope

**In scope**: `apps/docs/scripts/check-exports-and-links.ts`, `apps/docs/scripts/pages.ts` (create), `apps/docs/scripts/pages.test.ts` (create), `scripts/should-publish.test.ts` (create), `scripts/sync-lockfile-versions.test.ts` (create), `scripts/fixtures/fake-registry.ts` (create), `apps/docs/package.json` (`test` script), `turbo.json` (`docs#test` entry), `apps/docs/content/docs.json` (order fix), `apps/docs/README.md` (one line on the check).

**Out of scope**: `.github/workflows/*`, root `package.json`, `oxlint.config.ts`, coverage settings, `packages/logixlysia/**` (plan 270 and others work there). The two root scripts' source and CLI behavior: test them as they are.

## Steps

### Step 1: Move the docs checker's page helpers into `apps/docs/scripts/pages.ts`

Move fence, heading-id and link parsing there unchanged, plus a `linkProblems(links, idsByPage)` that returns the broken-link lines. The CLI imports them; its output is byte-identical.

**Verify**: `cd apps/docs && bun scripts/check-exports-and-links.ts` → same output as on `fbede9d`.

### Step 2: Add the nav check

In `pages.ts`: `mintlifyPages(docsJson)` (flattens `navigation.groups[].pages`, nested groups included), `blumePages(metaPages)` (expands folder entries from a folder→pages map into `features/startup` paths), and `navProblems({ pages, blume, mintlify })` (entries with no page, pages in neither nav, then the first position where the two orders differ). The CLI imports each `meta.ts`, reads `docs.json`, reports and prints `nav: checked N pages, M problems`.

**Verify**: the checker exits 1 naming `usage`; after moving `usage` to second in `docs.json` it exits 0.

### Step 3: Tests

`apps/docs/scripts/pages.test.ts`: heading ids (code spans, punctuation, trailing punctuation, duplicates that collide with an earlier `-1`), fences (backtick, tilde, longer outer fence holding a shorter one, info-string line does not close, indented code is not a fence, unclosed fence), links (docs route, site URL, query, trailing slash, title, same-page anchor, relative links not read, fenced links not read), and nav (each problem kind and the clean case). `scripts/*.test.ts`: run each root script as a subprocess in a temp dir, `should-publish.ts` with `--preload scripts/fixtures/fake-registry.ts` standing in for npm and a local bare repo as `origin`.

**Verify**: `cd apps/docs && bun run test` → all pass.

### Step 4: Wire the tests into `bun run check`

`apps/docs/package.json`: `"test": "bun test ./scripts ../../scripts"`. `turbo.json`: `"docs#test": { "dependsOn": [], "inputs": ["$TURBO_DEFAULT$", "$TURBO_ROOT$/scripts/**"] }` so the docs build is not a dependency and a root-script change reruns the tests.

**Verify**: `bun run check` → exit 0, turbo runs `docs:test`.

## Done criteria

- [ ] `bun run check` exits 0 and runs `docs:test`
- [ ] Reverting the `docs.json` fix makes `bun scripts/check-exports-and-links.ts` exit 1
- [ ] `git diff --stat origin/main...HEAD` lists only in-scope files

## STOP conditions

- The checker's output after step 1 differs from `fbede9d`.
- A nav problem other than the `usage` order appears and its fix is not obvious from git history.
- `bun test ../../scripts` cannot run the root tests from `apps/docs`.

## Maintenance notes

- Blume `pages` may list a folder; `blumePages` expands an entry only when that folder has a `meta.ts`. A folder without one would be reported as a missing page: add a `meta.ts` or teach the checker.
- The heading-id rule still does not cover a heading that holds a tag; the tests pin what it does cover.
- Root scripts are not typechecked by any task (`scripts/tsconfig.json` is unused); out of scope here.
