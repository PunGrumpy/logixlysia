# Plan 267: PostHog events without a user are sent as anonymous events

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/posthog.ts packages/logixlysia/__tests__/adapters/posthog.test.ts apps/docs/content/adapters/posthog.mdx`

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

`createPostHogTransport` sends every record whose `distinctIdField` (default `context.userId`) resolves to nothing under one shared `distinct_id`, `logixlysia-server`, as an identified event. For most apps that is every access line of an unauthenticated route. PostHog's docs ([Anonymous vs identified events](https://posthog.com/docs/data/anonymous-vs-identified-events)) say "PostHog's backend SDKs and API capture identified events by default", "anonymous events can be up to 4x cheaper than identified ones", and that `$process_person_profile` set to `false` makes an event anonymous. They also warn that events sharing a distinct id are merged into one person. So today the default bills the identified price for a single meaningless person. After this plan, those events go out anonymous; events with a user id are unchanged.

## Current state

- `packages/logixlysia/src/posthog.ts` — both PostHog transports. Only `createPostHogTransport` (the `/batch/` events path) is in scope. `createPostHogLogsTransport` (OTLP to `/i/v1/logs`) has no fallback id and already links a record without a user to no one.
- `posthog.ts:18`: `const DEFAULT_DISTINCT_ID = 'logixlysia-server'`.
- `posthog.ts:100-122` at `1f3f0d3`:

```ts
  const distinctId = options.distinctId ?? DEFAULT_DISTINCT_ID
  const distinctIdField = options.distinctIdField ?? DEFAULT_DISTINCT_ID_FIELD

  const distinctIdFor = (entry: LogEntry): string =>
    idAt(entry, distinctIdField) ?? distinctId

  return createHttpTransport({
    body: entries =>
      JSON.stringify({
        api_key: apiKey,
        batch: entries.map(entry => ({
          distinct_id: distinctIdFor(entry),
          event: eventName,
          properties: {
            ...flattenMeta(entry.meta),
            level: entry.level,
            message: defaultBody(entry)
          },
```

- `__tests__/adapters/posthog.test.ts` builds the transport, stubs `fetch` with `stubFetch()` and parses `stub.calls[0].body` as `CaptureBatch`. Model new tests on `'resolves distinct_id from the request context'`.
- `apps/docs/content/adapters/posthog.mdx` — options table (`distinctId` row) and the "Linking Logs to Persons" section, which says events "fall back to the static `distinctId`".
- `plans/README.md:379` recorded "An opt-in flag for anonymous events is a second step that changes person counts." This plan makes it the default instead, with no flag.

### Decision: default on, but not for an explicit `distinctId`

- **Default fallback (`distinctId` unset)**: anonymous. `logixlysia-server` is not a person anyone chose or queries; it only aggregates unrelated records, at the identified price.
- **Explicit `distinctId` set**: stays identified. The option's doc already sells it as "a service name for a backend acting as one identity". A user who set `billing-service` chose that person and may have insights or cohorts on it; making it anonymous would silently stop updating that profile. Keeping it identified also gives anyone who needs the old behaviour a way back: set `distinctId: 'logixlysia-server'`.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install` | exit 0 |
| Focused tests | `cd packages/logixlysia && bun test __tests__/adapters/posthog.test.ts` | all pass |
| API snapshots | `cd packages/logixlysia && bun test __tests__/api` | 0 fail |
| Full check | `bun run check` (repo root) | exit 0 |

## Scope

**In scope**: `packages/logixlysia/src/posthog.ts`, `packages/logixlysia/__tests__/adapters/posthog.test.ts`, `apps/docs/content/adapters/posthog.mdx`, `.changeset/posthog-anonymous-fallback-events.md` (create).

**Out of scope**: `createPostHogLogsTransport`; a new option or flag; changing the `logixlysia-server` id itself; a `$session_id` mapping (separate direction item).

## Git workflow

- Branch `improve/p19-267-posthog-records-without-a-user-are-anonymous` from `origin/main`.
- Commits: `fix(posthog): send events without a user as anonymous events` (source, tests, changeset), then `docs(posthog): explain when events without a user are anonymous`.
- Do not push or open a PR.

## Steps

### Step 1: Mark fallback events anonymous

In `createPostHogTransport`, resolve the user id once per entry. When it is `undefined` and `options.distinctId` is `undefined`, add `$process_person_profile: false` to `properties`, after the `flattenMeta` spread and before `level`/`message`. Keep `distinct_id` as `userId ?? options.distinctId ?? DEFAULT_DISTINCT_ID`. One short comment on why (price, shared meaningless person). Update the `distinctId` JSDoc to say an explicit id stays identified and the unset default sends anonymous events; drop its `@default` tag only if the text states the default.

**Verify**: `bun test __tests__/adapters/posthog.test.ts` → existing tests pass.

### Step 2: Tests

Add to the `logixlysia/posthog` describe block:

1. `sends records without a user as anonymous events`: one record with no meta, one with `context.userId: 'user-42'`; assert the first has `distinct_id: 'logixlysia-server'` and `properties.$process_person_profile === false`, the second has no `$process_person_profile` property.
2. `an explicit distinctId keeps its events identified`: `distinctId: 'billing-service'`, record without user; assert no `$process_person_profile` property.

**Verify**: test 1 fails with `src/posthog.ts` reverted to `1f3f0d3`, passes with the change.

### Step 3: Changeset and docs

Changeset `'logixlysia': patch`, saying plainly that person counts change: the `logixlysia-server` person stops receiving events. In `posthog.mdx`, update the `distinctId` row and replace the fallback sentence in "Linking Logs to Persons" with the two cases, linking PostHog's anonymous-events page.

**Verify**: `bun run check` exits 0.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The two new tests exist and pass; the first fails on `1f3f0d3`
- [ ] `bun test __tests__/api` shows no snapshot change (no public type changed)
- [ ] `git diff --stat origin/main...HEAD` lists only the four in-scope files

## STOP conditions

- `posthog.ts` no longer builds the batch body inline as excerpted.
- PostHog's docs no longer describe `$process_person_profile: false` as the way to send an anonymous event through the `/batch/` API.
- The API snapshot changes in anything other than the `distinctId` doc comment.

## Maintenance notes

- Person counts in PostHog drop for users on the default: `logixlysia-server` gets no new events. Reviewers should check the changeset says so.
- A meta key named `$process_person_profile` on an identified record passes through unchanged; on a fallback record the transport's `false` wins. Not worth a guard.
- Deferred: a per-record anonymous switch for explicit `distinctId` users, if anyone asks.
