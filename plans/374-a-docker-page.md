# Plan 374: The docs have a page on running in Docker, checked against a real container

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat e0fb5114..HEAD -- apps/docs/content/features apps/docs/content/adapters/overview.mdx`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: 370
- **Category**: docs
- **Planned at**: commit `e0fb5114`, 2026-12-17

## Why this matters

Docker appears in four sentences spread over three pages. Nobody is told that the app must be the process that gets the signal, that the default `json-file` driver keeps logs without a limit, or why a file sink fails as a non-root user. Each was reproduced for this plan.

## Current state

Measured with oven/bun:1.4.5-slim and `docker stop` (10 s grace), request logged, entries held by an adapter:

| Start command | handler | `--init` | time to stop | exit code |
| --- | --- | --- | --- | --- |
| `CMD ["bun", "src/index.ts"]` | no | no | 10.2 s | 137 |
| `CMD ["bun", "src/index.ts"]` | no | yes | 0.2 s | 143, entries lost |
| `CMD ["bun", "src/index.ts"]` | yes | no | 0.3 s | 0 |
| `CMD ["bun", "run", "start"]` | yes | no | 0.3 s | 0 |
| `CMD bun src/index.ts` (shell form) | yes | no | 10.2 s | 137, the handler never ran |
| `CMD bun src/index.ts` (shell form) | yes | yes | 0.2 s | 143, the handler never ran |

With `USER bun` and `logFilePath: './logs/app.log'` under a root-owned `/app`, every write fails with `EACCES: permission denied, mkdir '/app/logs'`. The handler from plan 370 stops a container with an open event stream in 3.2 s on Bun 1.4.5 and 4.2 s on Bun 1.3.14, both with exit code 0. A 40 KB JSON line is stored by the `json-file` driver as three entries of about 16 KB; `docker logs` prints it whole.

Docker's documentation, the source for every Docker claim on the page (link each where it is used):

- `docker stop` sends `SIGTERM`, then `SIGKILL` after 10 s on Linux: https://docs.docker.com/reference/cli/docker/container/stop/
- Shell form means the program is not PID 1 and gets no signals: https://docs.docker.com/reference/dockerfile/#entrypoint
- PID 1 "ignores any signal with the default action": https://docs.docker.com/reference/cli/docker/container/run/#attach
- `--init`: https://docs.docker.com/reference/cli/docker/container/run/#init
- `json-file` is the default driver and "By default, no log-rotation is performed"; `local` is recommended and rotates; `non-blocking` mode drops when its buffer is full: https://docs.docker.com/engine/logging/configure/
- `json-file` `max-size` defaults to unlimited and `max-file` to 1: https://docs.docker.com/engine/logging/drivers/json-file/
- the writable layer is destroyed with the container; volumes persist: https://docs.docker.com/engine/storage/volumes/
- `USER`, multi-stage builds, `.dockerignore`: https://docs.docker.com/build/building/best-practices/

Pages are MDX with `title` and `description` front matter; order is in `apps/docs/content/features/meta.ts`. `apps/docs/scripts` typechecks `ts` blocks and checks links. Read `features/file-logging.mdx` for the house style: short declarative sentences, no marketing.

## Scope

**In scope**: new `apps/docs/content/features/docker.mdx`, its entry in `features/meta.ts`, one link each from `adapters/overview.mdx` "Graceful Shutdown" and the sentence on Docker in `features/file-logging.mdx`. **Out of scope**: `src`, the shutdown handler itself (link to it, do not copy it), Kubernetes manifests, Compose beyond one snippet.

## Steps

1. Write the page, under about 120 lines, with these sections: **Log to stdout** (`preset: 'prod'`, why not a file); **Dockerfile** (multi-stage, `bun install --frozen-lockfile --production`, `USER bun`, exec form, `.dockerignore`); **Stopping** (the handler link, exec form, `--init` as an addition and not a replacement, `--stop-timeout` when the handler needs longer); **Log rotation** (driver options in one Compose snippet, `max-size` and `max-file`, or `local`); **Writing a file** (a volume, and a directory the non-root user owns; one container per file, linking Several Processes).
2. Build the page's own Dockerfile in a scratch directory with a small app that depends on the published `logixlysia`, run it, and `docker stop` it. Fix the page until it stops with exit code 0 in under 2 s. Run the file section's snippet too and show the log file exists. Remove the containers and images you made.
3. Send nothing to a real vendor: any adapter in an experiment must point at a local address.

## Done criteria

- [ ] The report quotes the build, the stop time, the exit code and the file listing from step 2
- [ ] `cd apps/docs && bun run validate` and `bun run build` exit 0
- [ ] `bun run check` exits 0 from the repository root
- [ ] `git status --short` and `git diff --stat origin/main` list no file outside the scope

## STOP conditions

- A Docker documentation link does not say what the page claims.
- A verification fails twice after a reasonable fix.

## Maintenance notes

Plan 375's CI job runs the same start command and handler, so it fails if the advice stops working.

## Git workflow

- Branch `improve/p21b-374-a-docker-page` from `origin/main`. Conventional Commits subjects such as `fix(output): handle empty log paths`, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
- A change to `packages/logixlysia/src` needs `.changeset/<slug>.md` with the front matter line `'logixlysia': patch` and one or two plain sentences for the changelog.
