# Plan 422: Evict the oldest memory record without copying the rest

P2 / perf / S / low risk / independent. Planned at `ccd2e160`, 2026-12-18.

## Why and where

`packages/logixlysia/src/testing.ts:278` uses `kept.slice(kept.length - maxRecords)` on every overflow. For 20,000 writes after filling the transport, a local Bun run took 101 ms at capacity 100 and 7,026 ms at 10,000.

## Scope and steps

1. Run `git diff --stat ccd2e160..HEAD -- packages/logixlysia/{src/testing.ts,__tests__/testing/memory-transport.test.ts}` (expect empty), then `bun install --frozen-lockfile`.
2. Measure before and after with `bun -e 'import {createMemoryTransport} from "./packages/logixlysia/src/testing";for(const maxRecords of [100,1000,10000]){const m=createMemoryTransport({maxRecords});for(let i=0;i<maxRecords;i++)m.log("INFO","hi");const t=performance.now();for(let i=0;i<20000;i++)m.log("INFO","hi");console.log(maxRecords,performance.now()-t,m.records.length)}'`. Retain exactly the capacity; remove capacity-dependent write cost. Do not put timings in CI.
3. Extend the scoped test at line 240 with multiple wraps and chronological reads including first match, last and clear. Run `bun test packages/logixlysia/__tests__/testing` before and after. In `src/testing.ts` grow storage lazily and overwrite the oldest slot in constant time. Preserve snapshots, waiters, timeout diagnostics and arbitrary valid capacities. No new exports or dependencies.
4. Include a patch changeset under `.changeset/`. Both the focused tests and `bun run check` must exit 0. Check `git status --short` for scope.

Branch `perf/memory-eviction`, one `perf(testing): ...` commit. Stop on drift, scope expansion, slower full-buffer writes or two failed fix attempts. The reviewer updates the index. Keep new readers in chronological order, not slot order.
