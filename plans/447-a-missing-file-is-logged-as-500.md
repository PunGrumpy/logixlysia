# Plan 447: a returned file that does not exist is logged as the 500 the client gets

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/index.ts apps/docs/content/features/formatting.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: M · **Risk**: MED (the hook that writes the line) · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p24-447-a-missing-file-is-logged-as-500`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

> **What was merged differs from this plan.** Bun 1.5 answers 404 for a missing file and 403 for one it may not read, so the line carries that status there. The check is synchronous and runs only where the plugin wraps the app; inside `group()` and with `aot: false` the line is as before. See the review record in [README.md](README.md).

## Why this matters

A route that returns `Bun.file(path)` or Elysia's `file(path)` for a path that does not exist answers 500: Bun opens the file after Elysia has returned the response. The line is already written by then, as `INFO 200`. Alerts, `sampling.tail.status` and `onError` see a success, no line carries the `ENOENT`, and with `INFO` head sampling there may be no line at all. The page on formatting says the line carries the status the client received. Reproduced on a real server on Bun 1.3.14 and 1.4.5.

## Current state

`packages/logixlysia/src/index.ts`: the fetch wrapper (`settle`, ~line 1330 to 1385) calls `finishRequest(request, record, responseStatus(response), …)` once Elysia returns a `Response`; `record.error` holds an error seen earlier, and a recorded error is logged by the same path. By then the handler's value is gone. The plugin's `onAfterHandle` hooks see that value (`responseValue` or `response`; read how the existing hook takes it on Elysia 1.4 and 2). Elysia's `file()` returns an `ElysiaFile` with `path` and, on Bun, `value` holding the `BunFile`. `apps/docs/content/features/formatting.mdx` (~line 41) says when a file response is logged.

## Scope

In: `packages/logixlysia/src/index.ts`, a small helper under `src/helpers/` if it reads better, a real-server test in `packages/logixlysia/__tests__/plugin/`, that docs paragraph, a changeset.

Out: a `new Response(Bun.file(path))`, whose file cannot be read back from the response; the `206` of a range request; what the client receives.

## Steps

1. Tests on a real server (`app.listen(0)`), checking the client's status and the line: `Bun.file(missing)`, `file(missing)`, both for a file that exists, an empty file, a directory, a handler that sets `status(404)` next to a missing file, and a `HEAD` request.
2. When the handler's value is a file with a path on disk, check that it exists before the line is written. If not, record an error with the code `ENOENT` and the path, and finish with 500, through the path that logs any other 5xx. An S3 file or a file from a descriptor or a blob gets no check.
3. A response that is not a file must not gain an `await`, a promise or a file-system call. Show it with the existing benchmark or a timing of 20,000 `app.handle` calls before and after.
4. Docs: the paragraph says what is covered, and that a file wrapped in a `Response` by hand is still logged with the response's own status, so check `exists()` first and return a 404.

## Changeset

Patch.

## STOP conditions specific to this plan

- The value cannot be seen on one of the supported Elysia lines without wrapping the handler.
- An `app.handle()` call, which never opens the file, would now report a status the caller does not get, and an existing test depends on it: report the choice.

## Maintenance notes

If Bun ever turns a missing file into an error before the response leaves, this check goes.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
