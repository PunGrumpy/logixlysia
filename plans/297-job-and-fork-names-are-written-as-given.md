# Plan 297: A job or fork name is written as given, not rewritten as a URL path

> **Drift check (run first)**: `git diff --stat 612274d..origin/main -- packages/logixlysia/src/utils/synthetic-request.ts packages/logixlysia/src/utils/request-url.ts packages/logixlysia/src/output/index.ts packages/logixlysia/src/logger/path-filter.ts`. Any change to `syntheticRequest` or `parseRequestUrlOnce` is a STOP condition. Another session is editing `src/index.ts` lines 860–1110: this plan must not edit `src/index.ts` at all.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug
- **Branch**: `improve/p20a-297-job-names-as-given`
- **Planned at**: commit `612274d`, 2026-12-15

## Why this matters

`runJob(name, fn)` and `log.fork(label, fn)` build a synthetic `Request` with `syntheticRequest('JOB', name)` (`src/utils/synthetic-request.ts`), which sets `url.pathname = path` on `http://logixlysia.local`. The URL parser percent-encodes and resolves dot segments, so the name the user gave is not what is logged:

| name               | logged path       |
| ------------------ | ----------------- |
| `nightly sync`     | `/nightly%20sync` |
| `a?b#c`            | `/a%3Fb%23c`      |
| `../../etc`        | `/etc`            |
| `reports/%2e%2e/x` | `/x`              |

The docs say "the job name is its path" (`apps/docs/content/features/background-jobs.mdx`, example `JOB /nightly-sync 200 412ms`). Two names (`a/../b` and `b`) collapse into one, and tail-sampling `paths` globs and `logFilter` path rules match the rewritten form.

After this plan, a job or fork line's path is `/` + the name as given (no `/` added when the name already starts with one), with only the control-character sanitising every logged path already gets. Every place that reads a request's path or URL for a job request (the text line, the JSON line, the transport record's `request.path`/`request.url`, sampling and path-filter matching) sees that same string.

## Current state (`packages/logixlysia/`)

- `src/utils/synthetic-request.ts`: `SYNTHETIC_ORIGIN = 'http://logixlysia.local'`; `labelRequest`; `jobRequests = new WeakSet<Request>()`; `isJobRequest`; `syntheticRequest(method, path)` sets `url.pathname = path`.
- `src/utils/request-url.ts`: `parseRequestUrlOnce(request)` → `{ pathname, search }` from `new URL(request.url)`, else the sanitized raw url.
- Readers of a request's path/URL: `grep -rn "parseRequestUrlOnce\|request.url" src` (at `612274d`: `src/index.ts:572,1024`, `src/logger/path-filter.ts:28-31`, `src/logger/emit.ts:108`, `src/logger/index.ts`, `src/output/index.ts:91-92`, `src/utils/redact.ts:~1353`).
- Callers of `syntheticRequest('JOB', …)`: `src/index.ts` `runJob` (~996) and `forkJob` (~1057). Do not edit them.

## Steps

1. Tests: find the existing `runJob` and `log.fork` tests (`grep -rln "runJob\|\.fork(" packages/logixlysia/__tests__`). Add: a job named `nightly sync` writes `JOB /nightly sync 200` on the text line and `"path":"/nightly sync"` (or however the record names it; check the existing assertions) in the transport record; `../../etc` stays `/../../etc`; `a?b#c` stays `/a?b#c` with no query split off; a name already starting with `/` is not doubled; a fork label behaves the same. Also a tail-sampling `paths: ['/nightly sync']` rule keeps that job's lines (find how existing sampling tests feed a job). Red on main.
2. Fix with the smallest surface: keep the given path beside the request in `synthetic-request.ts` (e.g. a `WeakMap<Request, string>` replacing or next to `jobRequests`, exported as a reader such as `jobPath(request)`), and make `parseRequestUrlOnce` return `{ pathname: jobPath, search: '' }` for such a request, passed through the same `sanitizeLogText` used for an unparsable URL. Then check each reader from the list above: those that call `parseRequestUrlOnce` are covered; those that read `request.url` directly (`src/output/index.ts:91-92`, `redact.ts`) must give the same path for a job request. Do it in those readers or in one helper they share; do not touch `src/index.ts`.
3. Docs: in `background-jobs.mdx`, one sentence that the name is written as given, spaces and all.
4. `bun run check`.

## Changeset

`.changeset/job-names-as-given.md`, patch: "A `runJob` or `log.fork` name is written as you gave it. It was put through URL parsing, so `nightly sync` was logged as `/nightly%20sync`, a `?` or `#` was encoded, and `..` segments were resolved away. Tail-sampling and `logFilter` path rules now match the name as given too."

## Done criteria

Red/green shown; `bun run check` exits 0; no change to `src/index.ts`.

## STOP conditions

- A reader of the path cannot be fixed without editing `src/index.ts`: report which and why.
- An existing test asserts the encoded form (`%20`): report it rather than flip it silently.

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
