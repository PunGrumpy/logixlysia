# Plan 270: The coverage gate sits just under the weakest file, and lint catches a hand-edited lockfile version

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat ea9b493..HEAD -- packages/logixlysia/bunfig.toml package.json scripts/sync-lockfile-versions.ts .github/CONTRIBUTING.md`

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx / tests
- **Planned at**: commit `ea9b493`, 2026-12-11

## Why this matters

Two gates are looser than they look. `packages/logixlysia/bunfig.toml` sets `coverageThreshold = { lines = 0.80, functions = 0.70 }` (plan 076). The suite's weakest file reaches 83.3% functions, so functions can fall about 13 points in any file without CI noticing. And `scripts/sync-lockfile-versions.ts --check` (plan 240) exists, but `bun run lint` does not run it, so a hand-edited workspace `version` in `bun.lock` is caught only when the release script rewrites it.

## Current state

**How Bun applies the threshold.** Bun's docs (`docs/test/configuration.mdx`): "A threshold makes `bun test` exit with code 1 when coverage is enabled and any file's line or function coverage is below it." A probe confirmed it on Bun 1.3.14 and 1.4.5: with `a.ts` at 100% functions and `b.ts` at 50%, `functions = 0.60` exits 1 although the "All files" row shows 75%. Bun prints no message when the threshold fails; the exit code is the only sign. Outside `--parallel`, the check runs only with the `text` reporter, so `test:coverage` (`--coverage-reporter=lcov`) never applies it. CI runs `bun run test`, which is `bun test --coverage` with the text reporter, so CI applies it.

**Where CI runs the gate** (`.github/workflows/validate.yml`): the `code-quality` Test leg (Elysia 1.4, Bun from `package.json` `devEngines`, 1.3.14), and the `elysia-2` legs: `next` on Bun 1.3.14 and `rc` on Bun 1.4.5.

**Per-file minima measured at `ea9b493`** (`bun test --coverage` in `packages/logixlysia`):

| Leg | Lowest functions | Lowest lines |
| --- | --- | --- |
| Elysia 1.4.32, Bun 1.3.14 | `src/output/file.ts` 85.71 | `src/helpers/otel-api.ts` 92.86 |
| Elysia 1.4.32, Bun 1.4.5 | `src/output/file.ts` 83.33 | `src/helpers/otel-api.ts` 84.62 |
| Elysia 2.0.0-rc.9, Bun 1.4.5 | `src/output/file.ts` 83.33 | `src/helpers/otel-api.ts` 84.62 |
| Elysia 2.0.0-beta.32 (next), Bun 1.3.14 | `src/output/file.ts` 85.71 | `src/helpers/status.ts` 86.11 |

**The lockfile check.** `scripts/sync-lockfile-versions.ts --check` prints `bun.lock: workspace versions match package.json` and exits 0 at `ea9b493` in about 0.3 s; with `packages/logixlysia`'s lockfile version edited to `0.0.1` it prints `bun.lock: packages/logixlysia 0.0.1 -> 6.17.0` and exits 1. Root `package.json`: `"lint": "ultracite check && bun scripts/check-changeset.ts"`.

**Docs.** `.github/CONTRIBUTING.md` lists what `bun run check` (line 59) and `bun run lint` (line 102) run. Neither it nor `apps/docs/content/contributing.mdx` states a threshold number.

## Scope

**In scope**: `packages/logixlysia/bunfig.toml`, root `package.json` (`lint` script only), `.github/CONTRIBUTING.md`.

**Out of scope**: `.github/workflows/*` (another session edits them), `turbo.json`, any `src/` file (so no changeset), new tests to lift `file.ts` or `otel-api.ts`.

## Steps

### Step 1: Run the lockfile check in lint

Append `&& bun scripts/sync-lockfile-versions.ts --check` to root `lint`. In `.github/CONTRIBUTING.md`, add the lockfile version check to the `bun run check` sentence and to the `bun run lint` bullet.

**Verify**: `bun run lint` → exit 0, last line `bun.lock: workspace versions match package.json`.

### Step 2: Raise the threshold to just under the weakest file

Set `coverageThreshold = { lines = 0.82, functions = 0.80 }`, with a comment saying Bun applies it per file and naming the two weakest files.

**Verify**: `cd packages/logixlysia && bun run build && bun test --coverage; echo $?` → 0 on Bun 1.4.5 (the lower leg).

## Done criteria

- [ ] `bun run check` exits 0 (rerun a timing test that fails under load on its own)
- [ ] `git diff --stat origin/main...HEAD` lists only the three in-scope files

## STOP conditions

- `sync-lockfile-versions.ts --check` exits non-zero on main.
- Any CI leg's per-file minimum is below the new threshold.

## Maintenance notes

- A new file with a low per-file number fails CI. Lower the threshold only with a reason in the comment, or add tests.
- `src/output/file.ts` and `src/helpers/otel-api.ts` are small, so one uncovered function or line moves them about 15 points. Covering them lets the threshold rise further; deferred, as it needs `src/`-adjacent test work.
- Bun 1.4.5 counts lines differently from 1.3.14 (`otel-api.ts` 84.62 vs 92.86). Recheck the minima when the `devEngines` pin moves.
