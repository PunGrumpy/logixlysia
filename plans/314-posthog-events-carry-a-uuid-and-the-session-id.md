# Plan 314: PostHog events carry a `uuid` that survives a retry, and the request's session id

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- packages/logixlysia/src/posthog.ts packages/logixlysia/__tests__/adapters/posthog.test.ts apps/docs/content/adapters/posthog.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition. Plan 320 changes `idValue` in `src/adapters/shared.ts` and may add tests to `posthog.test.ts`; that is expected and does not conflict.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug (part a), direction (part b)
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

**(a) Duplicate events.** `createPostHogTransport` posts events to PostHog's `/batch/` endpoint with no `uuid`. A request that PostHog stores but answers after the adapter's `timeout` (5 s by default) is retried with the same events, up to `retries` (2) times. PostHog de-duplicates "events that share the same `uuid`, `event` name, `distinct_id`, and UTC date of `timestamp`" (https://posthog.com/docs/data/events, "Event deduplication"), and without a client `uuid` it gives each copy a new one. So each late answer can store an event up to three times, which PostHog bills, and which skews counts, funnels and insights. PostHog's own SDKs set a top-level `uuid` on every event they queue for `/batch/` (`prepareMessage` in https://github.com/PostHog/posthog-js/blob/main/packages/core/src/posthog-core-stateless.ts).

Measured at `612274d5`: a stub that answers the first `/batch/` request after the 200 ms `timeout` received 2 requests with identical bodies, 2 events, and no `uuid` key.

After part (a), each entry gets one `uuid`, created the first time it is turned into an event and reused after. A retry reuses the request body, and a body split after a `413` is rebuilt from the same entries, so both carry the same ids and PostHog drops the copies.

**(b) Session replay.** PostHog links an event to a session replay through its `$session_id` property, and "server-side SDKs do not send `$session_id` by default"; a backend sets it from the frontend's session id (https://posthog.com/docs/data/sessions, "Server SDKs and sessions"). The PostHog Logs transport in this file already reads a session id from `context.sessionId` (option `sessionIdField`) and sends it. The events transport has no such option, so an app that merges the session id into its context gets replay links on its logs but not on its events. After part (b), the events transport takes the same `sessionIdField` option, with the same default, and sends the value as `$session_id`.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/posthog.ts`: both PostHog transports. Events at lines 47-125, Logs at 127-211.
- `__tests__/adapters/posthog.test.ts`: `describe('logixlysia/posthog', ...)` (line 71) for events; `describe('createPostHogLogsTransport', ...)` (line 252).
- `__tests__/adapters/helpers.ts`: `stubFetch(responses)` answers each call with the next stubbed response and repeats the last one; `stubEnv`.
- `apps/docs/content/adapters/posthog.mdx`: the events option table (lines 60-64), the Logs table (lines 89-96), "Payload" (line 102), and the session paragraph (line 138).

The events transport, `src/posthog.ts:90-125`:

```ts
export const createPostHogTransport = (
  options: PostHogTransportOptions = {}
): AdapterTransport => {
  const { apiKey, host } = resolveConnection(options, 'createPostHogTransport')
  const eventName = options.eventName ?? DEFAULT_EVENT_NAME
  const distinctIdField = options.distinctIdField ?? USER_ID_PATH

  const toEvent = (entry: LogEntry) => {
    const userId = idValue(getPath(entry.meta, distinctIdField))
    return {
      distinct_id: userId ?? options.distinctId ?? DEFAULT_DISTINCT_ID,
      event: eventName,
      properties: {
        ...flattenMeta(entry.meta),
        // PostHog bills identified events at up to 4x anonymous ones, and
        // the default id is one meaningless person shared by every record.
        ...(userId === undefined &&
          options.distinctId === undefined && {
            $process_person_profile: false
          }),
        level: entry.level,
        message: defaultBody(entry)
      },
      timestamp: entry.timestamp.toISOString()
    }
  }

  return createHttpTransport({
    body: entries =>
      JSON.stringify({ api_key: apiKey, batch: entries.map(toEvent) }),
    headers: { 'Content-Type': 'application/json' },
    name: 'PostHog',
    options,
    url: `${host}/batch/`
  })
}
```

How a body is built and retried, `src/adapters/shared.ts:1596-1612`: for each part of a batch, `body: input.body(part)` runs once and `postWithRetry` resends that same string on each retry. After a `413`, `postSplittingOn413` (`:607-643`) calls the poster again with `entries.slice(0, middle)` and `entries.slice(middle)`, so `body` runs again on the same `LogEntry` objects. An entry object is created once, in the transport's `log` (`:1620-1626`, `queue.push({ level, message, meta: snapshotMeta(meta ?? {}), timestamp })`), and kept until its batch ends. So a `WeakMap<LogEntry, string>` keyed by the entry gives one id per entry across retries and splits.

The session id source the Logs transport uses, `src/posthog.ts:22` and `:162-169`, `:188-199`:

```ts
const DEFAULT_SESSION_ID_FIELD = 'context.sessionId'
...
  /**
   * Dot-notation meta path resolved per log to the `sessionId` attribute,
   * linking the log to a PostHog session replay. The resolved value replaces
   * a top-level `sessionId` meta key; when it resolves to nothing, that key
   * is kept as it is.
   * @default 'context.sessionId'
   */
  sessionIdField?: string
...
  const distinctIdField = options.distinctIdField ?? USER_ID_PATH
  const sessionIdField = options.sessionIdField ?? DEFAULT_SESSION_ID_FIELD

  return createOtlpCore({
    attributes: entry => {
      const posthogDistinctId = idValue(getPath(entry.meta, distinctIdField))
      const sessionId = idValue(getPath(entry.meta, sessionIdField))
      ...
```

The `PostHogTransportOptions` interface (`src/posthog.ts:47-80`) has `apiKey`, `distinctId`, `distinctIdField`, `eventName`, `host`, in that alphabetical order.

The test pattern, `__tests__/adapters/posthog.test.ts:187-209`:

```ts
  test('sends records without a user as anonymous events', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'nobody', {})
      transport.log('INFO', 'someone', { context: { userId: 'user-42' } })
      await transport.flush()

      const [anonymous, identified] = (
        JSON.parse(stub.calls[0]?.body ?? '{}') as CaptureBatch
      ).batch
      ...
    } finally {
      stub.restore()
      restoreEnv()
    }
  })
```

`CaptureBatch` (line 14) types each event as `{ distinct_id, event, properties, timestamp }`; add `uuid?: string` to it.

The API snapshots in `__tests__/api/__snapshots__/` list export names only, so a new option field does not change them.

Repo conventions that apply here:

- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`. Do not name it anywhere in this change.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| PostHog tests | `cd packages/logixlysia && bun test __tests__/adapters/posthog.test.ts` | all pass |
| API snapshots | `cd packages/logixlysia && bun run build && bun test __tests__/api` | all pass, no snapshot change |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 (lint, changeset check, typecheck, build, tests) |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/posthog.ts` (`PostHogTransportOptions` and `createPostHogTransport`)
- `packages/logixlysia/__tests__/adapters/posthog.test.ts`
- `apps/docs/content/adapters/posthog.mdx`
- `.changeset/posthog-event-uuid.md` and `.changeset/posthog-event-session-id.md` (create)

**Out of scope** (do NOT touch):

- `createPostHogLogsTransport`: it already sends the session id, and OTLP has no event `uuid`.
- `src/adapters/shared.ts`: no change to how bodies are built, retried or split.
- Other adapters' bodies (Sentry's `event_id` is already random per event body; not this plan).
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p20b-314-posthog-event-ids` from `origin/main`.
- Two commits, one per part, each with its own source, tests, docs and changeset:
  1. `fix(posthog): give each event a uuid so a retried batch is stored once`
  2. `feat(posthog): send the request's session id as $session_id on events`
- Conventional Commits, lower case after the colon, a body that says why.
- No attribution of any kind: no `Co-Authored-By`, no "Generated with" line, no mention of AI, agents, assistants, plans or plan numbers, in commits or in pull request text.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do not push and do not open a pull request unless the reviewer who dispatched you says so. If you are told to open one, it is one pull request with both commits.

## Steps

### Step 1: Write the failing tests for the `uuid`

In `__tests__/adapters/posthog.test.ts`, add `uuid?: string` to the event type in `CaptureBatch`, then add to `describe('logixlysia/posthog', ...)`:

1. `'gives each event its own uuid'` — log two entries, flush, read the one body. Expect each event's `uuid` to match `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u`, and the two to differ.
2. `'a body split after a 413 repeats each event\'s uuid'` — `stubFetch([{ status: 413 }, { status: 200 }])`, transport with `apiKey: 'phc_test'`, log two entries, `await transport.flush()`. Expect 3 calls: the whole batch (answered `413`), then each half. Collect `uuid`s: from call 1, and from calls 2 and 3 together. Expect every id in call 1 to be a string, and the ids of calls 2 and 3, in order, to equal the ids of call 1.
3. `'a retried body repeats each event\'s uuid'` — `stubFetch([{ status: 500 }, { status: 200 }])`, options `{ apiKey: 'phc_test', retries: 1 }`, log one entry, flush. Expect 2 calls with identical bodies whose event has a string `uuid`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/posthog.test.ts -t "uuid"` → all three fail (no `uuid` on `main`). If any passes, STOP.

### Step 2: Give each entry one `uuid`

In `src/posthog.ts`, inside `createPostHogTransport`, before `toEvent`:

```ts
// One id per entry, reused when a retry or a 413 split sends it again,
// so PostHog stores it once.
const eventIds = new WeakMap<LogEntry, string>()
const eventIdOf = (entry: LogEntry): string => {
  let id = eventIds.get(entry)
  if (id === undefined) {
    id = crypto.randomUUID()
    eventIds.set(entry, id)
  }
  return id
}
```

In `toEvent`'s returned object add `uuid: eventIdOf(entry),` (keep keys sorted as the object already is: after `timestamp`). `crypto.randomUUID()` is global on Node 22 and Bun; `src/sentry.ts:234` already uses it.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/posthog.test.ts` → all pass, the three new tests included.

### Step 3: Prove the `uuid` tests fail on `main`'s source, then commit part (a)

```sh
git stash push -- packages/logixlysia/src/posthog.ts
cd packages/logixlysia && bun test __tests__/adapters/posthog.test.ts -t "uuid"; cd ../..
git stash pop
```

**Verify**: the middle command reports 3 fail; after `git stash pop`, `git diff --stat -- packages/logixlysia/src/posthog.ts` shows your change again.

Then the docs and changeset for part (a):

- `apps/docs/content/adapters/posthog.mdx`, section `## Payload` (line 102): after "Each event carries flat, chart-friendly properties:" and its table, before "PostHog processes events asynchronously", add: "Each event also carries a `uuid`, made once per record. A batch that is retried, or split after a `413`, sends the same ids again, so PostHog [stores each event once](https://posthog.com/docs/data/events)."
- Create `.changeset/posthog-event-uuid.md`:

  ```md
  ---
  'logixlysia': patch
  ---

  `createPostHogTransport` now gives each event a `uuid`, made once per record and sent again with it when a batch is retried or split after a `413`. PostHog de-duplicates on it, so a request PostHog stored but answered after the adapter's `timeout` no longer stores its events two or three times.
  ```

**Verify**: `bun run format && bun run lint` → exit 0. Commit 1.

### Step 4: Write the failing tests for `$session_id`

Add to `describe('logixlysia/posthog', ...)`:

1. `'sends context.sessionId as $session_id'` — log `{ context: { sessionId: 'sess_1', userId: 'user_1' } }` and one entry with `{}`. Expect the first event's `properties.$session_id` to be `'sess_1'`, and the second event to have no `$session_id` property (`expect(...properties).not.toHaveProperty('$session_id')`).
2. `'sessionIdField chooses another meta path'` — `createPostHogTransport({ apiKey: 'phc_test', sessionIdField: 'session.id' })`, log `{ session: { id: 'sess_2' } }`. Expect `properties.$session_id` to be `'sess_2'`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/posthog.test.ts -t "session"` → the two new tests fail (test 2 also fails `bun run typecheck` until Step 5 adds the option; that is expected).

### Step 5: Add `sessionIdField` to the events transport

In `src/posthog.ts`:

1. Add to `PostHogTransportOptions`, after `host` (alphabetical, like the Logs interface):

   ```ts
   /**
    * Dot-notation meta path resolved per log to the event's `$session_id`
    * property, linking the event to a PostHog session replay. The resolved
    * value replaces a `$session_id` meta key; when it resolves to nothing,
    * that key is kept as it is.
    * @default 'context.sessionId'
    */
   sessionIdField?: string
   ```

2. In `createPostHogTransport`, next to `distinctIdField`: `const sessionIdField = options.sessionIdField ?? DEFAULT_SESSION_ID_FIELD`.
3. In `toEvent`: `const sessionId = idValue(getPath(entry.meta, sessionIdField))`, and in `properties`, right after `...flattenMeta(entry.meta),`, add `...(sessionId !== undefined && { $session_id: sessionId }),`. It comes after the meta spread so the resolved value wins over a meta key of the same name, as in the Logs transport.
4. Update the factory's doc comment (lines 82-89): "Logs carrying a `userId` in the request context are linked to PostHog persons." becomes "Logs carrying a `userId` or `sessionId` in the request context are linked to the PostHog person and session replay."

**Verify**: `bun run typecheck` → exit 0. `cd packages/logixlysia && bun test __tests__/adapters/posthog.test.ts` → all pass. `cd packages/logixlysia && bun run build && bun test __tests__/api` → all pass with no snapshot change.

### Step 6: Prove the session tests fail on part (a)'s source, then commit part (b)

```sh
git stash push -- packages/logixlysia/src/posthog.ts
cd packages/logixlysia && bun test __tests__/adapters/posthog.test.ts -t "session"; cd ../..
git stash pop
```

**Verify**: the middle command reports the two new tests failing; after `git stash pop`, your change is back.

Docs and changeset for part (b), in `apps/docs/content/adapters/posthog.mdx`:

- Events option table (after the `distinctId` row, line 64): add `| \`sessionIdField\` | \`string\` | \`context.sessionId\` | Meta path resolved per log to the \`$session_id\` property |`.
- Line 138: replace "`createPostHogLogsTransport` also links a log to its session replay: it sends the value at `sessionIdField` (default `context.sessionId`) as the `sessionId` attribute, so merging" with "Both transports also link a log to its session replay: they send the value at `sessionIdField` (default `context.sessionId`), `createPostHogTransport` as the event's `$session_id` property and `createPostHogLogsTransport` as the `sessionId` attribute, so merging". At the end of that paragraph add: "PostHog counts an event in a session only when the id is a valid UUIDv7, which the id from `posthog-js` is ([sessions](https://posthog.com/docs/data/sessions))."
- Check that paragraph's next sentence ("A value resolved from `distinctIdField` or `sessionIdField` replaces a top-level `posthogDistinctId` or `sessionId` key in the log's own meta") still reads true; it describes the Logs transport. If it now reads as if it covered events, add "In PostHog Logs," at its start.

Create `.changeset/posthog-event-session-id.md`:

```md
---
'logixlysia': minor
---

`createPostHogTransport` takes a `sessionIdField` option, as `createPostHogLogsTransport` does, with the same default `context.sessionId`. The value it resolves is sent as the event's `$session_id` property, so an event links to its PostHog session replay when the frontend's session id is merged into the request context.
```

**Verify**: `bun run format && bun run lint` → exit 0. Commit 2.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed. `git log --oneline origin/main..HEAD` shows exactly the two commits.

## Test plan

- Part (a): three tests in `describe('logixlysia/posthog', ...)`: each event has a distinct UUID; a `413` split repeats the whole batch's ids; a retry repeats them. All fail on `main`.
- Part (b): two tests: the default path and a custom `sessionIdField`. Both fail before Step 5.
- Existing PostHog tests, the anonymous-event ones (lines 187-230) included, pass unchanged.

## Done criteria

- [ ] `grep -n "randomUUID\|WeakMap" packages/logixlysia/src/posthog.ts` prints at least two lines
- [ ] `grep -n "\$session_id" packages/logixlysia/src/posthog.ts` prints at least one line
- [ ] `cd packages/logixlysia && bun test __tests__/adapters/posthog.test.ts` reports 0 fail
- [ ] Steps 3 and 6 showed the new tests failing without the source change
- [ ] `.changeset/posthog-event-uuid.md` has `'logixlysia': patch`; `.changeset/posthog-event-session-id.md` has `'logixlysia': minor`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

Stop and report back (do not improvise) if:

- The excerpts of `createPostHogTransport`, `toEvent` or the Logs transport's session lines do not match the live code.
- Test 2 of Step 1 sees fewer than 3 calls: the `413` split does not rebuild the body the way "Current state" says.
- The ids differ between the whole batch and its halves after Step 2: an entry object is copied somewhere between the queue and `body`. Report where.
- The API snapshot tests change.
- A step's verification fails twice after a reasonable fix attempt.

## Maintenance notes

- The id is made lazily, the first time an entry becomes an event, and lives as long as the entry. If a later change copies entries between attempts (for example a redaction step inside the queue), the `WeakMap` misses and a retry gets new ids. The split test catches that.
- `crypto.randomUUID()` makes a version 4 UUID. PostHog's own SDKs use version 7, which sorts by time; the events docs ask only that each event has its own `uuid`. If PostHog starts to require version 7, generate one from `entry.timestamp`.
- `$session_id` is sent as the app gives it. PostHog counts an event in a session only for a valid UUIDv7, so an app that invents its own session ids gets no replay link, as the docs now say.
