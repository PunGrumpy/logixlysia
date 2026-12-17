# Plan 375: CI installs the packed package in a container and stops it with a stream open

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat e0fb5114..HEAD -- .github/workflows/validate.yml packages/logixlysia/scripts .github/CONTRIBUTING.md`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: 370, 376 (same workflow file)
- **Category**: tests / ci
- **Planned at**: commit `e0fb5114`, 2026-12-17

## Why this matters

Two things reach users and no job checks them. Nothing installs the packed tarball in a clean place and serves a request: every job resolves dependencies from the workspace, so a package missing from `dependencies`, or a file missing from `files`, would pass CI and break after publish. react-doctor, the reference for this pass, runs such a smoke test (`scripts/smoke-packed-cli-install.ts`). And nothing stops the server the way a platform does. One container covers both. Earlier passes rejected a Docker end-to-end sandbox of vendor backends; this is one image, no backends, and the maintainer asked for Docker.

## Current state

`packages/logixlysia/scripts/node-smoke.mjs` runs the built `dist` inside the workspace. `.github/workflows/validate.yml` has the jobs `security`, `code-quality`, `elysia-2`, `node` and `demo-smoke`; the `node` job is the pattern to copy, with actions pinned by commit SHA and emoji step names. `ubuntu-latest` has Docker.

Verified by the advisor: `npm pack` in `packages/logixlysia`, then `bun install --production` of the tarball in `oven/bun:1.4.5-slim`, gives a working app. `docker stop` sends `SIGTERM` and kills after 10 s (https://docs.docker.com/reference/cli/docker/container/stop/).

## Scope

**In scope**: `packages/logixlysia/scripts/container-smoke/` (an app file, a Dockerfile, a runner script), a `test:container` script in `packages/logixlysia/package.json`, one job in `validate.yml`, a paragraph in `.github/CONTRIBUTING.md` under "What CI adds" (and `apps/docs/content/contributing.mdx` if it repeats that list). **Out of scope**: `apps/elysia`, Compose, pushing an image, other workflows.

## Steps

1. The app: the plugin with `preset: 'prod'`, a transport that counts entries and prints `delivered <n>` from `flush`, a plain route, an endless event stream, and the stop handler from `apps/docs/content/adapters/overview.mdx`.
2. The Dockerfile: `oven/bun` slim at 1.3.14, the version in the root `packageManager` field,, the tarball and a generated `package.json` (Elysia at the version range the package's peer dependency accepts), `bun install --production`, `USER bun`, `CMD` in exec form.
3. The runner, in TypeScript run by Bun: pack into a temporary directory, build, run on a free port, wait until the server answers, request the plain route, open the stream, `docker stop`, then assert exit code 0, a stop time under the 10 s grace, that each stdout line is one JSON object, and `delivered 1`: Bun 1.3 writes no line for the stream that the forced stop cuts. Always remove the container, the image and the directory. Print the container's log on failure.
4. Prove it catches what it is for: run once with the handler reduced to a bare `await app.stop()` before the flush, and once with `pino` deleted from the packed `dependencies`. Both must fail. Put both outputs in the report and do not commit either change.
5. Add the job with `timeout-minutes: 10` and document the command.

## Done criteria

- [ ] `cd packages/logixlysia && bun run test:container` exits 0 and leaves no container or image behind
- [ ] Both breakages of step 4 make it fail
- [ ] `docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.12` reports nothing new
- [ ] `bun run check` exits 0 from the repository root
- [ ] `git status --short` and `git diff --stat origin/main` list no file outside the scope

## STOP conditions

- The job needs a registry login or a secret.
- A verification fails twice after a reasonable fix.

## Maintenance notes

Bump the image together with the root `packageManager` field. On Bun 1.4 the stream's line is delivered too, so the count becomes 2. The job pulls from Docker Hub, so a registry outage fails it; rerun before debugging.

## Git workflow

- Branch `improve/p21b-375-ci-stops-a-real-container` from `origin/main`. Conventional Commits subjects such as `fix(output): handle empty log paths`, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
- A change to `packages/logixlysia/src` needs `.changeset/<slug>.md` with the front matter line `'logixlysia': patch` and one or two plain sentences for the changelog.
