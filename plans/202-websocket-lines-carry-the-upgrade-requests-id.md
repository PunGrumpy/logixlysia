# Plan 202: WebSocket lifecycle lines carry the request id of their upgrade request

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/websocket/wrap-ws.ts packages/logixlysia/__tests__/websocket apps/docs/content/features/websocket.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

With `requestId` on (the `prod` preset turns it on), the HTTP line of a WebSocket upgrade carries `requestId`, and so does every line a handler writes through `ws.data.log`. The lines `wrapWs` writes itself, `WebSocket opened`, `WebSocket message` and `WebSocket closed`, carry only `wsId`. A probe on `bada614` showed the upgrade line with `requestId: 7303c43f-…` and the three lifecycle lines without it. Nothing in the log joins a connection's lifecycle to the request that opened it. After this plan the lifecycle lines carry the same `requestId`.

## Current state

`packages/logixlysia/src/websocket/wrap-ws.ts` wraps a route's `open`, `message` and `close` hooks. The line writer, lines 223-253:

```ts
  const logWs = (
    ws: WebSocketLike,
    key: ContextKey,
    path: string,
    kind: WsHookKind,
    extra: Record<string, unknown> | undefined,
    failure: HookFailure | undefined
  ): void => {
    const request = wsSyntheticRequest(path)
    if (pathFilter?.excludes(request)) {
      return
    }
    const beforeTime = wsTimings.get(key) ?? process.hrtime.bigint()
    const store: StoreData = { beforeTime }
    const closed = closedContexts.get(key)
    const live = contextStore.peekContext(ws)
    const accumulated = closed ? { ...closed, ...live } : live
    const wsId = ws.id
    const context =
      Object.keys(accumulated).length > 0 || extra
        ? { ...accumulated, ...extra, wsId }
        : { wsId }
```

The `open` hook, lines 394-409:

```ts
      open(ws) {
        const key = keyOf(ws)
        wsTimings.set(key, process.hrtime.bigint())
        closedContexts.delete(key)
        const done: Settle = failure => {
          writeLine(ws, key, path, 'open', undefined, failure)
        }
```

`wsTimings` is the per-socket state this plan mirrors: read how it is declared, set in `open`, read in `logWs`, and cleared on close, and do the same for the id.

The plugin pins the id on the upgrade request in `packages/logixlysia/src/index.ts:630-632`:

```ts
    if (requestIdConfig) {
      const choice = chooseRequestId(request, setHeaders, requestIdConfig)
      contextStore.pinContext(request, { requestId: choice.id })
```

`contextStore.peekContext(key)` returns the fields stored for a key without copying. On Elysia 1.4 the socket's `ws.data.request` is the upgrade `Request`, the same object the plugin pinned on; the probe confirmed `ws.data.request instanceof Request` with the id present in its context.

Tests that open a real socket: `packages/logixlysia/__tests__/websocket/wrap-ws-server.test.ts`. `packages/logixlysia/__tests__/_helpers/elysia.ts` exports `wsContext` and `isElysia2` for the differences between Elysia 1 and 2; CI also runs the suite on Elysia 2 pre-releases, so use those helpers wherever the test reads `ws.data`.

Docs: `apps/docs/content/features/websocket.mdx`.

## Commands you will need

Run from the repository root unless a row says otherwise. This machine has two cores, so run one test file while you iterate and the full check once at the end.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/<path>` | all pass |
| Fix formatting | `bun run format` | exit 0 |
| Lint and changeset check | `bun run lint` | exit 0 |
| Everything (lint, typecheck, build, all tests) | `bun run check` | exit 0, `0 fail` |

`bun run lint` runs oxlint and oxfmt through ultracite. Never disable a rule and never edit a lint or format config. Change the code until it passes.

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/websocket/wrap-ws.ts`
- `packages/logixlysia/__tests__/websocket/wrap-ws-server.test.ts` (or a new `wrap-ws-request-id.test.ts` beside it)
- `apps/docs/content/features/websocket.mdx`
- `.changeset/websocket-request-id.md` (create)

**Out of scope** (do NOT touch):

- `packages/logixlysia/src/index.ts` and the request-id middleware.
- The socket's own context bag: do not `mergeContext` the id into it. A handler's `ws.data.log` already carries the id by its own path, and writing into the user's bag would change what `getContext` returns to them.
- The synthetic `WS` request and its path.

## Git workflow

- You are already on branch `feat/websocket-request-id` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/websocket-request-id.md` with exactly this shape, the bump being `minor`:

  ```md
  ---
  'logixlysia': minor
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing test

With a real server, as `wrap-ws-server.test.ts` does it: an app with `logixlysia({ config: { requestId: true, transports: [capture] } })` and a `wrapWs` route. Open a socket, send one message, close it, wait for the three lifecycle lines. Assert:

- the upgrade's HTTP line has a string `context.requestId`;
- the `WebSocket opened`, `WebSocket message` and `WebSocket closed` lines each have `context.requestId` equal to it, and still have `context.wsId`.

Add a second test without `requestId` in the config: the lifecycle lines have no `requestId` key.

**Verify**: `cd packages/logixlysia && bun test __tests__/websocket` → the first new test fails because `requestId` is undefined on the lifecycle lines; the second passes.

### Step 2: Remember the id per socket

In `wrap-ws.ts`:

1. In `open`, find the upgrade request on the socket. Read it defensively from `ws.data` (the object may lack `request`), and accept it only when it is `instanceof Request`. If the socket type also exposes the request elsewhere on Elysia 2, read that as a fallback; do not guess a property that the types in this file do not show.
2. Read `contextStore.peekContext(thatRequest).requestId`. When it is a string, store it for this socket's key in a map declared beside `wsTimings`, with the same lifetime: cleared wherever `wsTimings` is cleared for that key.
3. In `logWs`, when an id is stored for the key, add it to the line's context as `requestId`. Fields the user merged keep priority over nothing here: put `requestId` so that it is not overwritten by `extra`, and keep `wsId` last as today.

**Verify**: `cd packages/logixlysia && bun test __tests__/websocket` → all pass.

### Step 3: Docs

In `apps/docs/content/features/websocket.mdx`, where the page lists what a lifecycle line carries (`grep -n wsId apps/docs/content/features/websocket.mdx`), add that with `requestId` on, each lifecycle line carries the `requestId` of the upgrade request, so one id joins the upgrade and the connection's lines.

**Verify**: `grep -n "requestId" apps/docs/content/features/websocket.mdx` → at least one match.

### Step 4: Changeset and full check

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- Two tests with a live socket, as in Step 1. Pattern: `wrap-ws-server.test.ts`. Use the file's existing waiting helpers; do not add fixed sleeps.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The new tests pass; the first failed before Step 2
- [ ] `grep -n "mergeContext" packages/logixlysia/src/websocket/wrap-ws.ts` shows no new call compared with `origin/main`
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- On this repository's Elysia version the socket gives no way to reach the upgrade `Request`.
- The upgrade request's context no longer holds `requestId` by the time `open` runs.

## Maintenance notes

- The id map must be cleared with `wsTimings`, or a long-lived server leaks one entry per connection. A reviewer should find the delete next to the `wsTimings` delete.
- CI runs this suite on Elysia 2 pre-releases. If the socket shape differs there, the test's use of `wsContext` and `isElysia2` is where to adapt.
