# Plan 443: tests start their child processes on the Bun that runs them

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/__tests__`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: tests · **Depends on**: none
- **Branch**: `improve/p24-443-child-tests-run-on-the-same-bun`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

Ten or so test files start a child with `'bun'` from `PATH`, not the Bun that runs the suite. Run through a pinned 1.3.14 binary with 1.5.0 on `PATH`, `plugin/stop-signal.test.ts` failed 25 of 25 times, because it takes its expected result from the runner's version. `AGENTS.md` names this kind of code, process exit and streams, as what passes on a newer Bun and hangs on the pinned one, so a local run can prove the wrong thing without saying so.

## Current state

`packages/logixlysia/__tests__/_helpers/run-script.ts:32` has `Bun.spawn(['bun', '-e', …])`. The same is in `plugin/shutdown-deadline.test.ts`, `otel/otel-real.test.ts`, `otel/otel.test.ts`, `api/surface.test.ts`, `api/errors-subpath.test.ts`, `logger/bundled-app.test.ts`, `logger/pino-pretty-timestamp.test.ts`, `logger/commonjs-bundle.test.ts`, `logger/lazy-pino.test.ts` and `logger/lazy-chalk.test.ts`. `chaos/swarm.test.ts:11`, `extensions/banner-version.test.ts` and `context/use-logger-fallback-warning.test.ts` already use `process.execPath`.

## Scope

In: files under `packages/logixlysia/__tests__`.

Out: `src`, the `node` branches of `lazy-pino.test.ts` and `lazy-chalk.test.ts`, scripts outside the test folder.

## Steps

1. Use `process.execPath` at each Bun spawn. In the two `lazy-*` files only the Bun case changes.
2. Verify with a Bun on `PATH` that is not the runner: `PATH=<dir of another bun>:$PATH <pinned bun> test plugin/stop-signal` passes.
3. `grep -rnE "\['bun'|^\s+'bun'," packages/logixlysia/__tests__` lists nothing that starts a process.

## Changeset

None, only tests change.

## STOP conditions specific to this plan

- A test needs the shim on `PATH`, for example to resolve a package manager.

## Maintenance notes

A new child-process test should go through `_helpers/run-script.ts`.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
