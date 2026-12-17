# Plan 370: The documented stop handler still flushes when a stream or WebSocket is open

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat e0fb5114..HEAD -- apps/docs/content/adapters/overview.mdx skills/logixlysia/SKILL.md packages/logixlysia/__tests__/plugin`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug / docs
- **Planned at**: commit `e0fb5114`, 2026-12-17

## Why this matters

The graceful shutdown handler in the docs awaits `app.stop()` with no limit. Bun's `server.stop()` waits for every active connection, so one open event stream or WebSocket keeps it pending for good. `flushLogixlysia` is then never reached, the platform kills the process, and every entry the adapters hold is lost. The page says the handler finishes "within 8 seconds".

Measured in a container (oven/bun:1.4.5-slim, Elysia 1.4.32, logixlysia 6.19.0, `docker stop` with its default 10 s grace):

| Handler | open stream | time to stop | exit code | entries delivered |
| --- | --- | --- | --- | --- |
| documented | no | 0.3 s | 0 | all |
| documented | yes | 10.2 s | 137 (SIGKILL) | none, flush never started |
| `app.stop()` raced with 3 s | yes | 3.2 s | 0 | all but the stream's own line |
| `app.stop()`, then `app.stop(true)` after 3 s | yes | 3.3 s | 0 | all, with the stream's line |

Those numbers are from Bun 1.4. On Bun 1.3.14, the version this repository pins, `app.stop(true)` itself never resolves while a stream is open, and neither does the first `app.stop()`. The forced stop therefore needs a limit of its own. The image `oven/bun:1.3.14-slim` then stops in 4.2 s with exit code 0, and only the stream's own line is missing.

## Current state

`apps/docs/content/adapters/overview.mdx`, section "Graceful Shutdown" (around line 161):

```ts
process.on('SIGTERM', async () => {
  await app.stop()
  await flushLogixlysia(options, { close: true, timeoutMs: 8000 })
  process.exit(0)
})
```

The sentence above it says "This handler stops the app, flushes and closes within 8 seconds, then exits". The paragraph below explains `timeoutMs` and the grace periods (Docker 10 s, Kubernetes 30 s). The bullet list before it says "A signal with no handler, such as a bare `SIGINT`, ends the process without even that."

`skills/logixlysia/SKILL.md` section 17 describes the flush timeout and points at section 15 for `flushLogixlysia`; it shows no signal handler. `docs:typecheck` compiles every `ts` block in both files.

Child-process tests use `runScript` in `packages/logixlysia/__tests__/_helpers/run-script.ts` with `CHILD_PROCESS_TIMEOUT_MS`; `__tests__/plugin/shutdown-deadline.test.ts` is the pattern.

## Scope

**In scope**: the two documents above, `apps/docs/content/migration-from-evlog.mdx` only if its one sentence on the handler becomes wrong, and one new test file `packages/logixlysia/__tests__/plugin/stop-signal.test.ts`.

**Out of scope**: `packages/logixlysia/src`. The library installs no signal handler on purpose. No changeset.

## Steps

1. Write the test first. A child process serves an app with the plugin, a transport that holds entries until `flush`, one plain route and one route that returns an endless `text/event-stream`. The child fetches both, keeps the stream open, sends itself `SIGTERM`, and runs the handler from step 2 with a short stop limit (about 200 ms). Assert exit code 0, and that the flushed entries include the plain request, and on Bun 1.4 the stream's line. Run the child with the old handler once by hand and record that it does not exit. **Verify**: `cd packages/logixlysia && bun test __tests__/plugin/stop-signal.test.ts` passes.
2. Replace the handler in `overview.mdx` with one that gives open requests a limit, then closes them:

   ```ts
   process.once('SIGTERM', async () => {
     // An open stream or WebSocket keeps `stop()` waiting, so close it after 3 s.
     const closeOpen = async () => {
       await sleep(3000)
       // Bun 1.3 never answers this call while a stream is open.
       await Promise.race([app.stop(true), sleep(1000)])
     }
     await Promise.race([app.stop(), closeOpen()])
     await flushLogixlysia(options, { close: true, timeoutMs: 4000 })
     process.exit(0)
   })
   ```

   `sleep` is `setTimeout` from `node:timers/promises`. Correct the sentences around it: up to 3 s for open requests, 1 s for the forced stop and 4 s for the flush, 8 s in all, below Docker's 10 s. Say why the second call is there.

3. In the bullet list, add the PID 1 case: as a container's first process (PID 1) the kernel ignores a signal that has no handler, so `docker stop` waits out its grace period and then kills the process. Link `https://docs.docker.com/reference/cli/docker/container/run/#init`.
4. Add the same handler to SKILL.md section 17 with one sentence on why.

## Done criteria

- [ ] The new test fails with the old handler and passes with the new one; the report quotes both outputs
- [ ] `bun run check` exits 0 from the repository root
- [ ] `git status --short` and `git diff --stat origin/main` list no file outside the scope

## STOP conditions

- The handler does not exit on both Bun 1.3.14 and the newest Bun.
- A verification fails twice after a reasonable fix.

## Maintenance notes

CI also runs the suite on Elysia `next` and `rc`, so the test must not read Elysia internals. Plan 374's Docker page links to this section.

## Git workflow

- Branch `improve/p21b-370-stop-handler-ends-open-connections` from `origin/main`. Conventional Commits subjects such as `fix(output): handle empty log paths`, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
- A change to `packages/logixlysia/src` needs `.changeset/<slug>.md` with the front matter line `'logixlysia': patch` and one or two plain sentences for the changelog.
