# Plan 228: A WebSocket upgrade's HTTP line logs status 101, the status the client got

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8ef9232..HEAD -- packages/logixlysia/src/index.ts packages/logixlysia/__tests__/websocket apps/docs/content/features/websocket.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition. Plan 225 changes `emitAccessLine` and `closeRequest` in `src/index.ts`; that alone is not a STOP.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: MED
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `8ef9232`, 2026-12-10

## Why this matters

When a client opens a WebSocket, the server answers the HTTP request with `101 Switching Protocols`, but the plugin's line for that request says `200`. Observed at `8ef9232` (Bun 1.4.5, Elysia 1.4.32, real server via `app.listen(0)`), the transport got `["INFO", 200, "http://localhost:…/ws"]` for an upgrade that succeeded. A later sibling module that mounts its own plugin instance logs the same `200`. Dashboards that count 2xx responses count every socket as a normal page hit, and nobody can find upgrades by status. This plan changes one logged value, `200` to `101`, on upgrades that succeeded and on nothing else.

## Current state

- `packages/logixlysia/src/index.ts`:

  ```ts
  // src/index.ts:187-188
  const responseStatus = (response: unknown): number =>
    response instanceof Response ? response.status : DEFAULT_STATUS
  ```

  The first plugin instance wraps the app's fetch handler. After `fetch` resolves it finishes the request with `responseStatus(response)`:

  ```ts
  // src/index.ts:954-998 (abridged)
  const wrapFetch =
    (fetch: (request: Request, server: unknown) => unknown) =>
    (request: Request, server: unknown): unknown => {
      const record = openRecord(request)
      record.seenByWrap = true
      const settle = async (): Promise<unknown> => {
        let response: unknown
        try {
          response = await fetch(request, server)
        } catch (error) {
          …
        }
        …
        finishRequest(
          request,
          record,
          responseStatus(response),
          response instanceof Response ? response.headers : undefined
        )
        return response
      }
      …
    }
  ```

- A later sibling module's instance never sees the wrap. It finishes the request in its hooks: `onAfterHandle` (line 1045) calls `finishUnwrapped(…, resolveHandledStatus(set.status, handled), …)`, which calls the same `finishRequest`. Both paths meet in `finishRequest(request, record, status, responseHeaders?)` (`src/index.ts:731-783`), which hands `status` to `closeRequest` (response enrichers, tail sampling via `finalizeRequest`) and to the line.
- The start hook already receives the server:

  ```ts
  // src/index.ts:1025-1027
  .onStart(({ server }): void => {
    startServer(server ?? undefined, options)
  })
  ```

- How Elysia upgrades. Elysia 1.4.32 (`node_modules/elysia/dist/adapter/bun/index.mjs:258` and `:295-379`) runs the `.ws()` route as a GET handler that calls `server.upgrade(context.request, { … })` on `context.server ?? app.server`. When `upgrade` returns `false`, the route returns `status(400, "Expected a websocket connection")`. When it returns `true`, the handler returns nothing and Elysia hands Bun a placeholder `Response` (status 200) that Bun discards, because the socket now owns the connection. Elysia 2 (`2.0.0-rc.7`, `dist/ws/route.mjs:537-567`) does the same with `app.server.upgrade(request, { … })` and the same 400 on `false`.
- Facts checked at `8ef9232`:
  - The server in `onStart` is the same object as `app.server`, and as the `server` Bun passes to `fetch`.
  - `upgrade` is not an own property of the Bun server object; it sits on the prototype and is writable. The object is extensible. Assigning `server.upgrade = wrapper` on the instance works, and Elysia's route then calls the wrapper.
  - A GET to the `.ws()` path with an `Upgrade: websocket` header but no valid handshake is refused by Bun (`upgrade` returns `false`) and answered `400`; the line already says `400`. A plain GET to the path answers `404`. A GET to any other route with an `Upgrade` header is a normal request.
  - `app.handle(request)` has no server: Elysia's upgrade fails and the route answers 400 or 500. Nothing to change there.
- CI runs the whole suite on Elysia 1.4 and, in `.github/workflows/validate.yml` job `elysia-2`, on the `next` (`2.0.0-beta.32`) and `rc` (`2.0.0-rc.7`, with Bun 1.4.5) tags. On Elysia 2 a `.ws()` route needs `.use(websocketCapability())` from `__tests__/_helpers/elysia.ts`.
- The real-server WebSocket test to copy: `__tests__/websocket/wrap-ws-server.test.ts` (`app.listen(0)`, `new WebSocket(…)`, `awaitOpen`, `waitFor`, `await app.stop()` in `finally`).
- Status text already knows 101 (`src/utils/status-text.ts:7`, `Switching Protocols`). `levelForStatus(101)` is `INFO`.
- `apps/docs/content/features/websocket.mdx:45` mentions "the upgrade's HTTP line" without its status.

The design, proved by a probe on `8ef9232`:

1. A module-level `const upgradedRequests = new WeakSet<Request>()` and `const patchedServers = new WeakSet<object>()` in `src/index.ts`, next to `lineOwners` (line 110). Module level, because every plugin instance in the process must see the same upgrade, whichever instance patched the server.
2. A small function `trackUpgrades(server: unknown): void`. It returns at once unless `server` is a non-null object with a function `upgrade` and is not in `patchedServers`. Otherwise it adds the server to `patchedServers`, keeps the original `upgrade`, and assigns a wrapper on the instance that calls the original with the same `this` and arguments and, when the result is `true` and the first argument is a `Request`, adds that request to `upgradedRequests`. It returns the original's result unchanged.
3. `onStart` calls `trackUpgrades(server)` before `startServer`.
4. `finishRequest` uses `SWITCHING_PROTOCOLS_STATUS` (`const SWITCHING_PROTOCOLS_STATUS = 101`, next to `DEFAULT_STATUS`) instead of the status it was given when `upgradedRequests.has(request)`. Because both the wrap path and the hook path go through `finishRequest`, one change covers both, and the enrichers and tail sampling see the same status as the line.

Repo conventions that apply here:

- Bun workspaces; the repo pins Bun 1.3.14 in `devEngines`. The published package is `packages/logixlysia`; paths below that start with `src/` or `__tests__/` are relative to it.
- Tests use `bun:test` and live in `packages/logixlysia/__tests__/<area>/*.test.ts`. A test asserts what a user of the package can observe (a record a transport received, a line written), not internal calls. Write each new test so that it fails before the fix, and watch it fail.
- Lint is Ultracite (oxlint + oxfmt): no nested ternaries, `for...of` over `.forEach`, no `any`, no unused code. Never disable a rule, never add a lint suppression or ignore comment, and never edit a lint or format config.
- Comments are rare in this code base. One short comment on `trackUpgrades` saying why (the placeholder response Elysia returns after an upgrade carries 200) is warranted. Never write an issue number, a plan number or a story of the change in a comment.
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
| Elysia 2 run (local, not committed) | `cd packages/logixlysia && bun add --dev elysia@2.0.0-rc.7 exact-mirror@^1.2.7 && bun run build && bun test __tests__/websocket` then `git checkout -- package.json ../../bun.lock && bun install --frozen-lockfile` | all pass; `git status` clean afterwards |
| Auto-format | `bun run format` | exit 0 |
| Final gate | `bun run check` | exit 0, `0 fail` |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/index.ts` (`trackUpgrades`, the two module-level sets, the constant, the `onStart` hook, and one line in `finishRequest`)
- `packages/logixlysia/__tests__/websocket/upgrade-status.test.ts` (create)
- `apps/docs/content/features/websocket.mdx` (one sentence)
- `.changeset/websocket-upgrade-logged-as-101.md` (create)

**Out of scope** (do NOT touch):

- `responseStatus` and `resolveHandledStatus`. The fix is a fact about the request, recorded where the upgrade happens, not a guess from the response.
- The WebSocket lifecycle lines from `wrapWs` (`src/websocket/wrap-ws.ts`). They keep their own statuses.
- Wrapping `server.upgrade` per request inside `wrapFetch`. Patch once, at start.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`. The Elysia 2 run above changes `package.json` and `bun.lock` temporarily; restore them before you commit.

## Git workflow

- Work on the branch your worktree already has, based on the commit your dispatcher names. Do not rename it and do not run `git fetch`, `git pull` or `git push`. The dispatcher pushes it as `fix/websocket-upgrade-logged-as-101`.
- Atomic Conventional Commits: the failing test first, then the fix with its changeset, then docs. Subject `type(scope): imperative summary`, lower-case after the colon; body in plain prose wrapped at 72 columns saying why. Example from this repo: `fix(plugin): log an error in a later module's route once`.
- No AI attribution of any kind: no `Co-Authored-By`, no `Signed-off-by`, no `Generated with` line, and no mention of AI, agents, assistants, models, plans or plan numbers in any commit, file, comment or changeset.
- Commit with `git -c commit.gpgsign=false commit ...` if signing does not answer. Never edit git config. Never force push.
- Do NOT open a pull request. Your dispatcher does.

## Steps

### Step 1: Write the failing tests

Create `__tests__/websocket/upgrade-status.test.ts`, modelled on `wrap-ws-server.test.ts`. Each test builds its app with `.use(websocketCapability())`, a capture transport (`disableFileLogging`, `disableInternalLogger`, `showStartupMessage: false`, `transports: [{ log }]`), `.listen(0)`, and stops the app in `finally`. Read the HTTP line as the transport call whose `meta.request.url` ends with the path and whose `meta.request.method` is `GET` (the lifecycle lines use method `WS`).

1. `an upgrade that succeeds is logged with 101`: one `.ws('/ws', { message(ws, m) { ws.send(m) } })` route. Open a `WebSocket`, wait for `open`, close it, and `waitFor` the GET line. Expect `status` `101` and level `INFO`.
2. `a refused upgrade keeps its 400`: `fetch` the same path with `headers: { upgrade: 'websocket' }` and no handshake headers. Expect the client status `400` and a line with `400`.
3. `a normal route with an Upgrade header keeps its 200`: `.get('/plain', () => 'ok')` fetched with `headers: { upgrade: 'websocket' }`. Expect `200` on the client and in the line.
4. `a later sibling module logs its upgrade with 101`: two modules, `users` (`.get('/u', …)`) and `chat` (`.ws('/ws', …)`), each with its own `logixlysia(...)` and its own capture transport, mounted with `app.use(users).use(chat)`. Open and close a socket on `/ws`. Expect `chat`'s transport to get one GET line with `101`, and `users`'s to get none.
5. `two apps in one process each see their own upgrades`: start two apps (two servers), open a socket on each, and expect `101` from both. This guards the module-level sets and the once-per-server patch.
6. `app.handle without a server is unchanged`: `await app.handle(new Request('http://localhost/plain', { headers: { upgrade: 'websocket' } }))` gives a `200` line. (No `listen` here.)

**Verify**: `cd packages/logixlysia && bun test __tests__/websocket/upgrade-status.test.ts` → tests 1, 4 and 5 fail with `200` where `101` is expected; 2, 3 and 6 pass.

Commit: `test(websocket): expect status 101 on an upgrade's line`.

### Step 2: Record the upgrade and use it

Implement the design in "Current state": the two sets and the constant at module level, `trackUpgrades`, the call in `onStart` before `startServer`, and in `finishRequest` one `const` that picks `SWITCHING_PROTOCOLS_STATUS` when `upgradedRequests.has(request)`, used everywhere `status` was used below it. Keep `finishRequest`'s signature.

Write the wrapper as a plain function that forwards `this` and its arguments (`original.apply(this, args)` or `Reflect.apply`), so Bun's native method still gets its own receiver. Do not use `bind`, and do not replace the prototype's method.

**Verify**: `cd packages/logixlysia && bun test __tests__/websocket/upgrade-status.test.ts` → all pass. Then `bun test __tests__/websocket __tests__/plugin __tests__/extensions` → all pass.

### Step 3: Elysia 2

Run the "Elysia 2 run" row of the commands table with `elysia@2.0.0-rc.7` (on Bun 1.4.5 or newer: rc.5 and later need it, as the workflow comment says), then again with `elysia@2.0.0-beta.32`. Restore `package.json` and `bun.lock` after each run and confirm with `git status --short`.

**Verify**: `bun test __tests__/websocket` passes on both tags, including the new file. If `bun --version` is below 1.4.4, run only the `beta.32` tag and say so in your report.

### Step 4: Changeset, docs, commit

Create `.changeset/websocket-upgrade-logged-as-101.md`:

```md
---
'logixlysia': patch
---

The HTTP line for a WebSocket upgrade that succeeds now logs status `101`, the status the client got. Before, it logged `200`, so upgrades were counted as ordinary successful requests. A refused upgrade keeps its `400`, and other requests are unchanged.
```

Commit source and changeset: `fix(plugin): log a WebSocket upgrade with status 101`.

In `apps/docs/content/features/websocket.mdx`, after the paragraph at line 45 that mentions "the upgrade's HTTP line", add one sentence: that line logs status `101` once the socket is open, and `400` when the upgrade is refused. Commit: `docs(websocket): give the upgrade line's status`.

**Verify**: `cd apps/docs && bun run typecheck` → exit 0.

### Last step: full checks

Run `bun run format`, then `bun run check`. It exits 0 with 0 failing tests. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- `__tests__/websocket/upgrade-status.test.ts`, the six tests in Step 1, on a real server.
- The whole `__tests__/websocket` directory on Elysia 1.4.32, `2.0.0-beta.32` and `2.0.0-rc.7` (Step 3).
- `bun run check` → 0 fail.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "SWITCHING_PROTOCOLS_STATUS = 101" packages/logixlysia/src/index.ts` prints one line
- [ ] `.changeset/websocket-upgrade-logged-as-101.md` exists with `'logixlysia': patch`
- [ ] `git diff --name-only 8ef9232..HEAD -- packages/logixlysia/src` lists only `packages/logixlysia/src/index.ts`
- [ ] `git diff 8ef9232..HEAD -- package.json packages/logixlysia/package.json bun.lock` is empty
- [ ] `bun run check` exits 0
- [ ] Your report says which Elysia 2 tags you ran and with which Bun
- [ ] `git log --format=%B <base>..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- The wrap cannot reach the server: `onStart` receives no server, or a server whose `upgrade` is not the function Elysia calls (test 1 still logs `200` after Step 2, or the wrapper is never called). Report what `onStart` received on which Elysia version. Do not fall back to guessing from the response or the `Upgrade` header.
- Assigning `upgrade` on the server throws, or the socket stops opening once the wrapper is in place (the native method rejects the receiver).
- On an Elysia 2 tag the new tests fail while the same tests pass on 1.4, and the cause is not the Bun version note above.
- An existing test asserts `200` on an upgrade's line. Report it; do not change it to make this pass.
- A step's verification fails twice after a reasonable fix attempt.

## Maintenance notes

- The patch lives on the server object for the server's lifetime and is installed once per server (`patchedServers`). If a future Elysia stops calling `server.upgrade`, test 1 fails and shows it.
- If Elysia ever answers an upgrade with a real 101 `Response`, `responseStatus` would already give 101 and this patch becomes redundant. Delete it then.
- Reviewer: check that the wrapper returns exactly what the original returned, and that a request is added to the set only when the result is `true`.
