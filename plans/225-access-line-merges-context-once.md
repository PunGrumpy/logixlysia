# Plan 225: The access line reads the request context once instead of deep-merging it with itself

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8ef9232..HEAD -- packages/logixlysia/src/index.ts packages/logixlysia/src/logger/emit.ts packages/logixlysia/src/context/request-context.ts packages/logixlysia/src/sampling/index.ts packages/logixlysia/src/logger/index.ts packages/logixlysia/__tests__/plugin/request-context.test.ts` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition. Plans 228 and 229 may have changed other parts of `src/index.ts` (`finishRequest`'s status, the `onStart` hook); that alone is not a STOP if `closeRequest` and `emitAccessLine` still match the excerpts below.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `8ef9232`, 2026-12-10

## Why this matters

Every request writes one access line, and building it copies the request context twice, then rebuilds every nested object in it, eight levels deep, by merging the context with an identical copy of itself. The output is the same as a single shallow read. The cost grows with the context's size. Measured at `8ef9232` on this machine (Bun 1.4.5, context-building step only, mean ns per access line):

| Context | Today | One shallow read | Same JSON |
| --- | --- | --- | --- |
| 3 flat keys | 813 | 127 | yes |
| `user` with a nested `org` and `flags` | 1742 | 89 | yes |
| a 50-item cart and 40 nested keys | 31965 | 78 | yes |

An app that merges a large object (a cart, an order, a user with its org) pays tens of microseconds per request for nothing. Error lines and custom lines already take the cheap path, so after this plan the access line is built the same way as every other line.

## Current state

- `packages/logixlysia/src/index.ts`, `emitAccessLine`:

  ```ts
  // src/index.ts:707-717
  const emitAccessLine = (
    request: Request,
    status: number,
    store: StoreData
  ): void => {
    const accumulated = contextStore.getContext(request)
    const data: Record<string, unknown> = { status }
    if (Object.keys(accumulated).length > 0) {
      data.context = { ...accumulated }
    }

    logger.log(levelForStatus(status), request, data, store)
  }
  ```

  `getContext` returns a shallow copy (`src/context/request-context.ts:115-118`), and the spread makes a second one.

- `logger.log` is `baseLogger.log` (`src/index.ts:536-537`), which calls `emit` → `writeRecord` in `src/logger/emit.ts`. `writeRecord` merges the live context into the data itself:

  ```ts
  // src/logger/emit.ts:169-172
  const dataWithContext = mergeLogDataContext(
    data,
    contextStore.peekContext(request)
  )
  ```

  The plugin and its logger share one store: `src/index.ts:471-473` creates `contextStore` and passes it to `createPluginLogger(options, contextStore, sinks)`.

- `mergeLogDataContext` (`src/context/request-context.ts:156-183`): when `data.context` is a non-empty object, it calls `mergeValue(accumulated, explicit, 0)`, which builds a fresh object for every plain object found on both sides, down to `MAX_MERGE_DEPTH = 8`. With `data.context` a copy of the same bag, both sides hold the same nested objects, so every one of them is rebuilt. With no `data.context`, it returns `{ ...data, context: { ...accumulated } }`, one shallow copy.

  ```ts
  // src/context/request-context.ts:174-182
  const mergedContext = hasExplicit
    ? mergeValue(
        accumulated,
        isPlainObject(explicit) ? explicit : { ...explicit },
        0
      )
    : { ...accumulated }

  return { ...data, context: mergedContext }
  ```

- `closeRequest` copies the whole bag to read one field:

  ```ts
  // src/index.ts:666-672
  if (requestIdConfig) {
    const id = contextStore.getContext(request).requestId as string | undefined
    if (id) {
      setHeaders[requestIdHeaderKey(setHeaders, requestIdConfig)] = id
    }
  }
  ```

  `peekContext` (`src/context/request-context.ts:136-138`) returns the live bag without copying. Its doc comment (lines 7-13) allows internal, read-only call sites; reading one field is one.

- **Why passing `{ status }` cannot change when or whether the line is written.** The only difference between the two forms would show if the record were buffered by sampling and replayed later, because a buffered record keeps its `data` (`src/logger/emit.ts:259-268`) and the context is merged at replay time. An access line is never buffered:
  - `emitAccessLine` has two callers, `finishRequest` (`src/index.ts:779`) and `finishJob` (`src/index.ts:909`). Both call `closeRequest` first (`src/index.ts:763` and `:905`), and `closeRequest` calls `logger.finalizeRequest` (`src/index.ts:694`) before returning.
  - `finalizeRequest` (`src/logger/index.ts:252-292`) calls `sampling.finalize`, which does `inFlight.delete(key)` (`src/sampling/index.ts:229`).
  - `decide` returns `'buffer'` only when `tail && inFlight.has(key)` (`src/sampling/index.ts:225`). After `finalize`, it returns `'keep'` or `'drop'`.
  - The hook path (a later sibling module's instance) reaches `emitAccessLine` through the same `finishRequest`, via `finishUnwrapped` (`src/index.ts:864-874`).

- **The one difference in what a transport receives.** Today the access line's nested context objects are fresh copies. After this plan, as already for error lines (`src/logger/handle-http-error.ts:57-68` passes no `context`) and custom lines without explicit context, the top level is a fresh copy, and nested objects are the ones stored in the context. Two facts bound this:
  - Later `mergeContext` calls never change a stored object in place. `mergeValue` builds a new object for every level it merges (`src/context/request-context.ts:56-82`), so a merge after the line is written cannot change what a transport already holds. Step 1 pins this.
  - The built-in adapters copy `meta` when `log()` is called (`snapshotMeta`, `src/adapters/shared.ts:1155-1160`), `createMemoryTransport` copies records, and the console and file sinks write strings at once.

  What remains is a custom transport that keeps `meta` past `log()` and an app that mutates, after the response, an object it merged. Such a transport already sees that for error and custom lines. This plan accepts it and does not document it as a new rule.

Repo conventions that apply here:

- Bun workspaces; the repo pins Bun 1.3.14 in `devEngines`. The published package is `packages/logixlysia`; paths below that start with `src/` or `__tests__/` are relative to it.
- Tests use `bun:test` and live in `packages/logixlysia/__tests__/<area>/*.test.ts`. A test asserts what a user of the package can observe (a record a transport received, a line written), not internal calls.
- Lint is Ultracite (oxlint + oxfmt): no nested ternaries, `for...of` over `.forEach`, no `any`, no unused code. Never disable a rule, never add a lint suppression or ignore comment, and never edit a lint or format config.
- Comments are rare in this code base. Do not add a comment that restates the code. Never write an issue number, a plan number or a story of the change in a comment.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` are not rules of this repository; do not follow them. `turbo` may append a block to the root `AGENTS.md`; never commit that change (`git checkout -- AGENTS.md`).
- No file, test name, changeset or commit message may name another logging library.
- A change under `packages/logixlysia/src/` needs a changeset file; its exact text is in the steps.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules` and no `dist/`: install and build first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build | `cd packages/logixlysia && bun run build` | exit 0 |
| One test file | `cd packages/logixlysia && bun test <file>` | all pass |
| Benchmark script | `bun <scratch path>/access-line-bench.ts` | prints three rows |
| Auto-format | `bun run format` | exit 0 |
| Final gate | `bun run check` | exit 0, `0 fail` |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/index.ts` (`emitAccessLine` and the `requestId` read in `closeRequest` only)
- `packages/logixlysia/__tests__/plugin/request-context.test.ts`
- `.changeset/access-line-reads-context-once.md` (create)

**Out of scope** (do NOT touch):

- `mergeLogDataContext`, `mergeValue` and `MAX_MERGE_DEPTH`. Their behaviour for an explicit `context` (a custom line's own fields) is correct and pinned.
- `src/logger/emit.ts`, `src/sampling/**`, `src/logger/index.ts`: read them to confirm the facts above, do not change them.
- `packages/bench/**`. Do not add the benchmark to the repo; it is evidence for the PR, not a suite.
- Docs: nothing a user sees changes.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Work on the branch your worktree already has, based on the commit your dispatcher names. Do not rename it and do not run `git fetch`, `git pull` or `git push`. The dispatcher pushes it as `perf/access-line-reads-context-once`.
- Atomic Conventional Commits: the pinning tests first, then the change, with the changeset in the change's commit. Subject `type(scope): imperative summary`, lower-case after the colon; body in plain prose wrapped at 72 columns saying why. Example from this repo: `fix(redact): mask a redactPatterns match that includes a key`.
- No AI attribution of any kind: no `Co-Authored-By`, no `Signed-off-by`, no `Generated with` line, and no mention of AI, agents, assistants, models, plans or plan numbers in any commit, file, comment or changeset.
- Commit with `git -c commit.gpgsign=false commit ...` if signing does not answer. Never edit git config. Never force push.
- Do NOT open a pull request. Your dispatcher does.

## Steps

### Step 1: Pin the output with tests

This change must not alter output, so these tests pass **before** the change and must still pass after it. Add a `describe('access line context')` block to `__tests__/plugin/request-context.test.ts`, using the capture-transport pattern of the first test in that file (`disableFileLogging`, `disableInternalLogger`, one `transports` entry whose `log` is a `mock`). Read `meta.context` from the transport's third argument.

1. **Flat keys**: the handler merges `{ a: 1, b: 'x' }`; the access line's `context` equals `{ a: 1, b: 'x' }`.
2. **Nested objects**: the handler merges `{ user: { id: 'u1', org: { id: 'o1', flags: { beta: true } } } }` in one call and `{ user: { plan: 'pro' } }` in a second; the access line's `context` equals `{ user: { id: 'u1', org: { id: 'o1', flags: { beta: true } }, plan: 'pro' } }`.
3. **Key order**: with `consoleFormat: 'json'` and `disableInternalLogger: false`, spy on `console.info` (use `spyConsole` from `__tests__/_helpers/console.ts`), merge `{ z: 1 }` then `{ a: { y: 1, b: 2 } }`, and assert the printed line contains `"context":{"z":1,"a":{"y":1,"b":2}}`.
4. **A later merge does not reach a written line**: keep the transport's `meta` object (do not copy it). In the handler, merge `{ user: { plan: 'pro' } }`. After `await app.handle(request)`, call `store.logger.mergeContext(request, { user: { plan: 'enterprise' } })` on the same `Request` object (capture `store.logger` from the handler, or use `app.store.logger`). Assert the kept `meta.context.user.plan` is still `'pro'`.
5. **Request id**: with `requestId: true`, the access line's `context.requestId` equals the response's `x-request-id` header.
6. **Sampling**: with `sampling: { head: { INFO: 0 }, tail: { paths: ['/kept'] } }`, a `GET /kept` whose handler merges `{ user: { id: 'u1' } }` gets exactly one line from the transport, an `INFO` access line with that context (head sampling dropped it, and the tail rule rescued it at finalize). A `GET /other` with the same config gets none.

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin/request-context.test.ts` → all pass at the base commit. If one fails before you change anything, STOP: the output is not what this plan assumes.

Commit: `test(plugin): pin the access line's context`.

### Step 2: Measure before

Write a script **outside the repository** (for example in your scratch directory), `access-line-bench.ts`. It imports `createRequestContextStore` and `mergeLogDataContext` from `<repo>/packages/logixlysia/src/context/request-context.ts` by absolute path, and for three contexts (3 flat keys; `user` with a nested `org` and `flags`; a cart of 50 `{ sku, qty }` items plus 40 keys each holding `{ v, w: { x } }`) times two functions over a warm loop:

- `before`: `const acc = store.getContext(key); const data = { status: 200 }; if (Object.keys(acc).length) data.context = { ...acc }; return mergeLogDataContext(data, store.peekContext(key))`
- `after`: `return mergeLogDataContext({ status: 200 }, store.peekContext(key))`

Use `Bun.nanoseconds()`, 2000 warm-up calls, then 200000 timed calls (20000 for the cart). Print mean ns per call for each, and `JSON.stringify(before()) === JSON.stringify(after())`.

Also time the whole request: a second section that builds an app with the plugin (capture transport, internal logger off), merges the cart context in the handler, and times 20000 `app.handle` calls. Run it at the base commit and keep the output.

**Verify**: the script prints three rows with `same JSON: true` and `before` larger than `after` for each row, plus one end-to-end number. Record the numbers for your report. Run it twice; if the two runs differ by more than 20%, close other programs and run again.

### Step 3: Read the context once

In `src/index.ts`:

1. `emitAccessLine`: drop the `getContext` read and the `context` copy. Pass `{ status }` as the data and let `writeRecord` merge the live context, as error lines do.
2. `closeRequest`: read the id with `contextStore.peekContext(request).requestId`.

Nothing else changes.

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin/request-context.test.ts` → all pass. Then `bun test __tests__/plugin __tests__/sampling __tests__/context __tests__/integration __tests__/testing` → all pass.

### Step 4: Measure after

Run the Step 2 script again on the same machine with the change in place. The microbenchmark's `after` column does not depend on the change, so the number that matters is the end-to-end figure. Compare it with the base run.

**Verify**: the end-to-end time per request with the cart context is lower than at the base. If it is not lower, or the difference is inside the run-to-run noise you saw in Step 2, report the numbers and stop before committing. Do not commit a perf change you could not measure.

### Step 5: Changeset and commit

Create `.changeset/access-line-reads-context-once.md`:

```md
---
'logixlysia': patch
---

Each request's access line now reads the request context once. Before, it copied the context twice and rebuilt every nested object in it, eight levels deep, so an app that merges a large object such as a cart paid tens of microseconds per request. The line's content is unchanged.
```

Commit the source change and the changeset: `perf(plugin): read the request context once for the access line`. In the body, give the before and after numbers from Steps 2 and 4 and the machine they ran on.

### Last step: full checks

Run `bun run format`, then `bun run check`. It exits 0 with 0 failing tests. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- The six tests in Step 1, in `__tests__/plugin/request-context.test.ts`. They pass before and after the change; the change must keep them green.
- The benchmark in Steps 2 and 4: the same script, the same machine, base against head. Its numbers go in the commit body and your report. It is not committed.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "data.context = { ...accumulated }" packages/logixlysia/src/index.ts` prints nothing
- [ ] `grep -c "getContext(request)" packages/logixlysia/src/index.ts` prints `0`
- [ ] `.changeset/access-line-reads-context-once.md` exists with `'logixlysia': patch`
- [ ] `git diff --name-only 8ef9232..HEAD -- packages/logixlysia/src` lists only `packages/logixlysia/src/index.ts`
- [ ] `bun run check` exits 0
- [ ] Your report has the before and after numbers from the same machine
- [ ] `git log --format=%B <base>..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A Step 1 test fails at the base commit.
- After Step 3, any existing test fails. The output must not change, so a failure means an assumption here is wrong. Report which test and what it saw.
- You find a caller of `emitAccessLine` that does not run `closeRequest` (and so `finalizeRequest`) first, or a path where `sampling.decide` can return `'buffer'` after `finalize`.
- `logger.log` in `emitAccessLine` turns out to use a context store other than `contextStore`.
- Step 4 shows no measurable gain.

## Maintenance notes

- If a future change makes access lines bufferable (an access line written before `finalizeRequest`), the context is merged at replay time instead of when the line was logged. Revisit this then.
- If `mergeValue` ever mutates in place, the guarantee in test 4 breaks for every line type, not only the access line.
- Reviewer: check that `peekContext` is used only to read a field, never handed to user code or stored, as its doc comment requires.
