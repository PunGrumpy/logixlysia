# Plan 420: Drain entries buffered by an asynchronous transport write

P1 / bug / M / medium risk / independent. Planned at `ccd2e160`, 2026-12-18.

## Why and where

`packages/logixlysia/src/output/index.ts:208` starts `Promise.allSettled(pendingTransportWork)` alongside `runTransportLifecycle(options, 'flush', signal)`. A transport that appends after an await can still hold the last entry when shutdown or a serverless flush returns. Conversely a transport can depend on `flush` to settle `log`.

## Scope and steps

1. Run `git diff --stat ccd2e160..HEAD -- packages/logixlysia/{src/output/index.ts,__tests__/plugin/shutdown.test.ts}` (expect empty), then `bun install --frozen-lockfile`.
2. In that shutdown suite, follow the `baseConfig` and `app.handle` pattern at line 136. Gate an async write, start `flushLogixlysia`, release the write after the initial drain and assert actual delivery before close. `bun test packages/logixlysia/__tests__/plugin/shutdown.test.ts` must first fail on missing delivery.
3. In that output module retain the eager drain and follow up only for transports with outstanding writes at the snapshot. Preserve the 1,024 bound, error reporting, deadline, parallel progress and no extra calls on synchronous transports. Cover a write released by flush. Do not change adapters or public types.
4. Add a patch changeset under `.changeset/`. Run `bun test packages/logixlysia/__tests__/{plugin/shutdown*,plugin/wait-until*,output/pending-transports*}` and `bun run check`; both must exit 0. Check `git status --short` for scope.

Branch `improve/p22-flush`, one `fix(output): ...` commit. Stop on drift, a deadlock, an out-of-scope edit or two failed fix attempts. The reviewer updates the index. Review future lifecycle changes for late buffering and aborted deadlines together.

## Reconciliation

[PR #928](https://github.com/PunGrumpy/logixlysia/pull/928) independently landed the follow-up drain at `77ebeacd`. Its final version limits the second flush to affected transports. Verified with a slow transport whose write depends on the first flush and a synchronous sibling. No duplicate patch is needed.
