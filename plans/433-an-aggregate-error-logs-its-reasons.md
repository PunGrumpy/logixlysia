# Plan 433: an `AggregateError` logs the errors it holds

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/utils/error.ts packages/logixlysia/src/utils/json.ts packages/logixlysia/src/logger/create-logger.ts`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: M · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p24-433-an-aggregate-error-logs-its-reasons`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

A handler that awaits `Promise.any` and gets no result throws an `AggregateError`. Its line has no reason at all: JSON gives `"message":"","error":{"message":"","name":"AggregateError"}`, and the text line is `ERROR GET /agg 500 2ms` with nothing after it. The inner errors sit in `errors`, which is not enumerable, and Bun's `stack` does not hold them. Database drivers and `fetch` on Node also throw this class for a failed connection.

## Current state

`packages/logixlysia/src/utils/error.ts`: `STRUCTURED_ERROR_KEYS` (~line 230) lists the fields copied from an error and has no `errors`. `normalizeReadable` attaches `cause` through `attachCause`, to `MAX_CAUSE_DEPTH = 3`, with each cause normalised by the same function, and `withCause` replaces a cause that cannot be read. `packages/logixlysia/src/utils/json.ts`: `toJsonShape` copies the enumerable fields plus `message`, `name` and `cause`. The text tree is in `packages/logixlysia/src/logger/create-logger.ts`; read how it prints `cause`.

## Scope

In: those three files, `src/utils/redact.ts` only if a test shows an inner error is not masked, tests in `__tests__/utils/` and `__tests__/plugin/`, the page in `apps/docs/content` that describes `cause` on the error line, a changeset.

Out: the adapters, `desertant.ts`, the validation error summary.

## Steps

1. For an `AggregateError` (`instanceof AggregateError`, or an `Error` whose own `errors` is an array and whose name is `AggregateError`), attach `errors`: the first 10 entries, each normalised like a cause and counted against the same depth. When there are more, add how many were left out in a form that fits the code. An app error with its own `errors` field, such as a validation library's, keeps today's output.
2. When its message is empty, the line message says how many errors it holds and the first reason, such as `2 errors: replica a: ECONNREFUSED`. Keep a message that is set.
3. Text mode prints each inner error under the line the way a cause is printed.
4. `toJsonShape` writes `errors` for an `AggregateError` in a context object.
5. Tests: a real `Promise.any` through the plugin, JSON and text; an inner error whose message holds an email with `autoRedact` on; an entry that is a string; a cycle (an error that holds itself); 50 entries; a throwing `errors` getter; an app class with its own `errors` array.

## Changeset

Patch.

## STOP conditions specific to this plan

- An existing snapshot changes for an error that is not an `AggregateError`.

## Maintenance notes

`errors` and `cause` share one depth limit. Raise both or neither.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
