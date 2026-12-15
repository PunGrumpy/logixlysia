# Plan 330: The lockfile takes every advisory fix its declared ranges allow

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- bun.lock`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dependencies / security
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

`bun audit` lists 147 known advisories in `bun.lock` (3 critical, 64 high). 115 of them, all three critical ones included, are fixed by versions the manifests already allow. `shell-quote` and `launch-editor` come in through `@changesets/cli`, which the release job installs while it holds the npm identity. `fast-copy` 4.0.4 (moderate) is the only one under the published package, through `pino-pretty`.

## Current state

- `bun.lock` at `612274d5`: `cross-spawn@7.0.6`, `proxy-addr@2.0.7`, `shell-quote@1.10.0`, `fast-copy@4.0.4`.
- The repository pins Bun 1.3.14 (`package.json` `devEngines`), which has no `bun audit fix`. Bun 1.4 has it. Verified by the advisor: the lockfile Bun 1.4.4 writes is accepted by `bunx bun@1.3.14 install --frozen-lockfile`.

## Scope

**In scope**: `bun.lock` only. **Out of scope**: every `package.json`; `--latest`; `overrides`.

## Steps

1. With Bun 1.4 run `bun audit fix`. **Verify**: `git status --short` lists only `bun.lock`; `bun audit` ends with `34 vulnerabilities` or fewer, none critical.
2. **Verify** `bunx bun@1.3.14 install --frozen-lockfile` exits 0, then `bun run check` and `bun run build` exit 0.

## Done criteria

- [ ] `cd packages/logixlysia && bun audit --production` prints `No vulnerabilities found`
- [ ] Only `bun.lock` changed

## STOP conditions

- The pinned Bun rejects the lockfile, or the docs build fails.

## Maintenance notes

The advisories left need a major version a dependent does not accept yet: `tar` 8 (through `@mapbox/node-pre-gyp`), `css-what`, `glob`, `zod` 3, `path-to-regexp` 6.1 and others, all in the docs site and the video package.

## Git workflow

- Branch `improve/p20c-330-in-range-advisory-fixes` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
