# Plan 425: Snapshot the time before keeping or queuing a record

P2 / bug / S / low risk / independent. Planned at `2ea25225`, 2026-12-19.

In `packages/logixlysia/src`, `testing.ts:149` and `desertant.ts:801` keep `details?.time ?? new Date()` by reference. Mutating that Date after logging changes the observed time. `types/config.ts:7` promises the time of logging, not delivery.

1. Run `git diff --stat 2ea25225..HEAD -- packages/logixlysia/{src/{testing,desertant,adapters/shared,utils/entry-time}.ts,__tests__/{testing/memory-transport,adapters/desertant}.test.ts}` (expect empty), then `bun install --frozen-lockfile`.
2. Extend the timestamp cases in those two suites. Change the supplied Date after `log` and assert the original instant at `memory.last()` and the wrapped sink after `flush`. Check an invalid Date falls back to receipt time. Run `bun test packages/logixlysia/__tests__/{testing/memory-transport,adapters/desertant}.test.ts` and see the changed instant first.
3. Move `entryTime` from `src/adapters/shared.ts:1564` into `src/utils/entry-time.ts` and use it at all three sites. Keep the intrinsic Date read and invalid-time fallback. Avoid throwing on the common absent-time path. Do not pull HTTP machinery into the wrapper or change exports or queue policy.
4. Add a patch changeset under `.changeset/`. Run `bun test packages/logixlysia/__tests__/{testing/memory-transport,adapters/desertant,adapters/invalid-time}.test.ts` and `bun run check` on Bun 1.3.14. Both must exit 0; verify scope with `git status --short`.

Branch `improve/p23-425-time`, one `fix(transports): ...` commit. Stop on drift, scope changes, changed valid timestamps or two failed fix attempts. The reviewer maintains the index. Snapshot before any future asynchronous work, including failure forwarding.
