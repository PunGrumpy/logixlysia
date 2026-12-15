# Plan 296: The docs say each process needs its own log file

> **Drift check (run first)**: `git diff --stat 612274d..origin/main -- apps/docs/content/features/file-logging.mdx apps/docs/content/features/log-rotation.mdx apps/docs/content/configuration.mdx`. A change to the `logFilePath` sections is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: docs (finding deferred in the nineteenth pass as "several processes rotating one file can lose lines")
- **Branch**: `improve/p20a-296-one-process-per-log-file`
- **Planned at**: commit `612274d`, 2026-12-15

## Why this matters

The file sink assumes it is the only writer. `src/output/file-sink.ts:~200` reads the file's size once when it opens it, and rotation renames the live path and, with `compress: true`, removes the uncompressed archive after gzipping it (`src/output/rotation-manager.ts`). A second process (Node `cluster`, PM2 cluster mode, several Bun workers with `reusePort`, two containers on one volume) keeps writing through its own handle to the renamed or deleted file. A repro with two processes, `maxSize` rotation and `compress: true` lost 1,771 to 2,296 of 6,000 lines. Nothing in the docs warns about it. Making rotation safe across processes needs a cross-process lock or a single writer, which is a design change; the honest fix today is to document the limit and the setup that works.

After this plan, the file logging and rotation pages say that one log file must have one writing process, and show the pattern that works: a path per process (e.g. ``logFilePath: `./logs/app-${process.pid}.log` `` or a worker id), or console JSON output collected by the platform.

## Steps

1. `apps/docs/content/features/file-logging.mdx`: add a short `## Several processes` section after Basic Usage/Configuration: two sentences on the limit and why (each process keeps its own size count and file handle, and rotation renames the file under the others), then the code example with a per-process path, and a pointer to console JSON for platforms that collect stdout.
2. `apps/docs/content/features/log-rotation.mdx`: one sentence near the top linking to that section (rotation is where lines are lost).
3. `apps/docs/content/configuration.mdx`, `### logFilePath`: one sentence, "one process per file", linking to the section.
4. Keep to the docs' style: short declarative sentences, no exclamation, code in backticks. Run the docs checker and the gate: `bun run check`. If the repo has a docs-specific check (`grep -n docs package.json apps/docs/package.json scripts/*.ts`), run it too.

No changeset: the diff does not touch `packages/logixlysia/` (confirm `scripts/check-changeset.ts` agrees; if it demands one, add an empty changeset the way the repo does for docs, `grep -l "^---$" -r .changeset` history: `git log --diff-filter=A --format=%h -- .changeset | head`).

## Done criteria

`bun run check` exits 0; the diff touches only the three `.mdx` files; the new section renders in the docs build (`bun run build` passes for `apps/docs`).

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
