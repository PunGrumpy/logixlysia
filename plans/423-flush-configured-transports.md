# Plan 423: Wait only for the configured transports

P1 / bug / S / medium risk / independent. Planned at `2ea25225`, 2026-12-19.

`apps/docs/content/api-reference.mdx:67` promises the transports in `options` and all file sinks. In `packages/logixlysia/src/output/index.ts:255`, `Promise.allSettled(pendingTransportWork)` also waits for unrelated transports. One stalled app can exhaust another's shutdown deadline.

1. Run `git diff --stat 2ea25225..HEAD -- packages/logixlysia/{src/output/index.ts,__tests__/output/flush-after-pending-log.test.ts}` (expect empty), then `bun install --frozen-lockfile`.
2. In that test file use `slowTransport` and `logOneLine` to hold a write on A. Flush B through `flushLogixlysia` and verify it completes without a shutdown error while A is still pending. Release A even on failure. Run `bun test packages/logixlysia/__tests__/output/flush-after-pending-log.test.ts` and see it fail first.
3. In that output module remove the global wait, not the global 1,024 tracking bound. Keep `flushTransport`'s own snapshot, eager flush, second drain and deadline. Shared transports must still wait. Do not change file sinks or public types.
4. Add a patch changeset under `.changeset/`. Run `bun test packages/logixlysia/__tests__/{output,plugin/shutdown*,plugin/wait-until*}` and `bun run check` on Bun 1.3.14. Both must exit 0; verify scope with `git status --short`.

Branch `improve/p23-423-flush`, one `fix(output): ...` commit. Stop on drift, scope changes, a deadlock or two failed fix attempts. The reviewer maintains the index. Check future shutdown edits against both independent and shared transports.
