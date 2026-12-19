# Plan 421: Log each completed dispatch of a reused Request

P1 / bug / M / medium risk / independent. Planned at `ccd2e160`, 2026-12-18.

## Why and where

In `packages/logixlysia/src/index.ts:576` `if (existing)` returns even a closed record. `finishRequest` at line 867 then returns immediately. Two successive `app.handle(req)` calls for the same GET return 200 twice but emit only one access line. An earlier dispatch's context must not become the next one's.

## Scope and steps

1. Run `git diff --stat ccd2e160..HEAD -- packages/logixlysia/{src/index.ts,src/context/route.ts,src/sampling/index.ts,__tests__/plugin/reused-request.test.ts}` (expect empty), then `bun install --frozen-lockfile`.
2. Create that test using `createMemoryTransport` and Elysia as in `__tests__/testing/memory-transport.test.ts`. Handle the same GET twice sequentially, check both lines, fresh generated ids and no first-only fields. Exercise default and `aot: false`. Run `bun test packages/logixlysia/__tests__/plugin/reused-request.test.ts` and see the lost line before editing production code.
3. In the scoped source files renew closed state at dispatch entry only, not on a late hook or logger call. Reuse `contextStore.clearContext`. Check timing, discard, scope, route and later plugin instances. Do not clone or consume the request, change public types or redesign overlapping dispatches. Never replace a live stream.
4. In the reuse suite, log an INFO line from each of two visits with `head: { INFO: 0 }` and `tail: { status: 500 }`. Respond with 503 then 200. Only the first visit should be kept. In `src/sampling/index.ts:190` clear the previous rescue when a new sampling window begins, not when the error response ends: later lines from that same visit must still be kept.
5. Add a patch changeset under `.changeset/`. `bun test packages/logixlysia/__tests__/{plugin,sampling}` and `bun run check` must exit 0; `git status --short` must show only scoped files.

Branch `fix/request-reuse`, one `fix(plugin): ...` commit. Stop on drift, scope expansion, duplicate lines or two failed fix attempts. The reviewer updates the index. Recheck early exits and hook ordering on Elysia upgrades. [PR #917](https://github.com/PunGrumpy/logixlysia/pull/917) changed the full-buffer check in `decide`, not the start of a sampling window; preserve it.

## Revision after review

Clearing the context and the sampling verdict at entry passed the initial tests but changed what an earlier handler's `log` saw. A delayed `onAfterResponse` could also close the next visit with status 200 before its handler set 201. With sibling plugins and `aot: false`, the first instance could keep its open record after the sibling had written the line.

This supersedes the reset in steps 3 and 4. Keep the original Request for the app and use the dispatch record as the key for both context and sampling. That includes `src/context/request-context.ts`, `src/logger/emit.ts` and `src/logger/index.ts` instead of `src/sampling/index.ts`. Check the identity of Elysia's `set` before finishing a dispatch from a late hook. The reuse suite must include an asynchronous second handler in both modes, a request id supplied by the first plugin and a delayed first logger writing while the second handler runs. The delayed line must keep the first id and its fields must not reach the second line.

An error in a group may still need its line after the next visit starts. Keep the earlier record by `set` and use it through finalization, including response fields in `src/context/enrich.ts`. With INFO sampled out, a 500 followed by a 201 must keep only the failed visit's buffered line and error, with its original id and context. Run the reuse suite with both `aot` settings on Elysia 1.4 and the `next` and `rc` tags.

After [PR #941](https://github.com/PunGrumpy/logixlysia/pull/941), use `openDispatch` to capture each invocation's `waitUntil`. The reuse case in `__tests__/plugin/wait-until.test.ts` must now see one hand-off to A and one to B, not just one to A. A late line still belongs to the invocation that created its logger.
