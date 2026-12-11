# Plan 288: Sentry, Datadog and OTLP receive the request's user id under their own user attribute

> **Numbering**: this plan was written before the second set was renumbered. 255 and 258 are drafts that the first set's plans 261 and 267 replaced, and 264 and 265 are plans 284 and 285.

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/adapters/shared.ts packages/logixlysia/src/adapters/otlp-core.ts packages/logixlysia/src/posthog.ts packages/logixlysia/src/sentry.ts packages/logixlysia/src/datadog.ts packages/logixlysia/__tests__/adapters/sentry.test.ts packages/logixlysia/__tests__/adapters/datadog.test.ts packages/logixlysia/__tests__/adapters/otlp.test.ts apps/docs/content/adapters/sentry.mdx apps/docs/content/adapters/datadog.mdx apps/docs/content/adapters/otlp.mdx` Plans 255, 264 and 265 edit other parts of `shared.ts`, and plan 258 edits the body of `createPostHogTransport`; those changes are expected. Compare only the excerpts below; a mismatch in them is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none (if plan 258 is open, merge it first; both touch `src/posthog.ts`)
- **Category**: direction
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

The docs teach one way to say who made a request: `log.mergeContext({ userId })` (`apps/docs/content/features/request-context.mdx:83`, `apps/docs/content/usage.mdx:71`). The PostHog adapters read that `context.userId` and link the log to the person. The Sentry, Datadog and OTLP adapters send it only as an ordinary field (`context.userId`), so none of those backends knows it is a user: Sentry's log views show no user, Datadog's user facets and RUM correlation stay empty, and OpenTelemetry backends that group by `user.id` see nothing.

After this plan, the same `context.userId` reaches each backend under its documented user attribute as well: Sentry log attribute `user.id`, Datadog standard attribute `usr.id`, and, with `semanticConventions: true`, the OTLP and HyperDX attribute `user.id`. The original `context.userId` field stays. A record that already carries the target attribute keeps its own value.

Vendor names, checked on 2026-12-11:

- Sentry: `user.id` — "The user ID. Maps to `id` in the User payload." (https://develop.sentry.dev/sdk/telemetry/logs/, "User Attributes"). Data the user sets manually is exempt from the `sendDefaultPii` rule there.
- Datadog: `usr.id`, string, "The user identifier." (https://docs.datadoghq.com/standard-attributes/, User).
- OpenTelemetry: `user.id`, string, "Unique identifier of the user.", stability Development (https://opentelemetry.io/docs/specs/semconv/registry/attributes/user/).

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/posthog.ts` — reads the id with a private helper, `src/posthog.ts:46-54`:

  ```ts
  const idAt = (entry: LogEntry, path: string): string | undefined => {
    const resolved = getPath(entry.meta, path)
    if (typeof resolved === 'string' && resolved.length > 0) {
      return resolved
    }
    if (typeof resolved === 'number') {
      return String(resolved)
    }
  }
  ```

  used at line 108 (`idAt(entry, distinctIdField)`, events) and lines 188-189 (`idAt(entry, distinctIdField)`, `idAt(entry, sessionIdField)`, Logs). `DEFAULT_DISTINCT_ID_FIELD = 'context.userId'` (line 20). If plan 258 merged, line 108 is inside a `toEvent` function instead; the call is the same.

- `src/adapters/shared.ts` — `getPath(meta, path)` (around line 1290) and `flattenMeta` (around line 1278) live here; this is where the shared helper goes.

- `src/sentry.ts:152-175`, the attributes of one log item:

  ```ts
  const envelope = (entries: LogEntry[]): string => {
    const items = entries.map(entry => {
      // Spread and `Object.fromEntries` define own properties, so a
      // `__proto__` key is kept.
      const attributes: Record<string, SentryAttribute> = {
        ...staticAttributes,
        ...Object.fromEntries(
          Object.entries(flattenMeta(entry.meta)).map(([key, value]) => [
            key,
            toSentryAttribute(value)
          ])
        ),
        ...namedAttributes
      }
  ```

- `src/datadog.ts:111-141`, one event (`toEvent`). It spreads `entry.meta`, so a meta `usr` object would already be at the top level:

  ```ts
  const toEvent = (entry: LogEntry): Record<string, unknown> => {
    const event: Record<string, unknown> = {
      ...entry.meta,
      ddsource: source,
      message: defaultBody(entry),
      service: configuredService ?? recordService(entry) ?? DEFAULT_SOURCE,
      status: entry.level.toLowerCase(),
      timestamp: entry.timestamp.toISOString()
    }
    ...
    if (typeof entry.meta.status === 'number') {
      event.http = { status_code: entry.meta.status }
    }
    return event
  }
  ```

- `src/adapters/otlp-core.ts:74-110`, `semconvAttributes(flat)`, the list of semantic-convention attributes added when `semanticConventions: true`. Each candidate is `[key, value | undefined]`, and the last line skips a key the record already has:

  ```ts
  const candidates: [key: string, value: OtlpAnyValue | undefined][] = [
    ['http.request.method', isHttp ? asString(method) : undefined],
    ...
    ['gen_ai.usage.output_tokens', asInteger(flat['context.ai.outputTokens'])],
    [
      'gen_ai.response.finish_reasons',
      ...
    ]
  ]
  return candidates.flatMap(([key, value]) =>
    value && !Object.hasOwn(flat, key) ? [{ key, value }] : []
  )
  ```

  `flat` is `flattenMeta(entry.meta)`, so the id is at `flat['context.userId']` (a string, or a number; a BigInt is already a string). The OTLP and HyperDX adapters both use this core; the PostHog Logs transport does too but never sets `semanticConventions`.

- Tests: `__tests__/adapters/sentry.test.ts` (`'sends a log envelope to the project envelope endpoint'`, line 88), `__tests__/adapters/datadog.test.ts` (`'sends logs to the v2 intake with status and meta'`, line 74), `__tests__/adapters/otlp.test.ts` (`describe('semanticConventions', ...)`, line 635, with its `sentRecord(meta, options)` helper).

- Docs: `apps/docs/content/adapters/sentry.mdx:71-81` (Payload list), `apps/docs/content/adapters/datadog.mdx:72-79` (Payload list), `apps/docs/content/adapters/otlp.mdx:88-111` (the semantic-conventions table and notes). `apps/docs/content/adapters/hyperdx.mdx:80` links to the OTLP table and needs no change.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Adapter tests | `cd packages/logixlysia && bun test __tests__/adapters` | all pass |
| API snapshots | `cd packages/logixlysia && bun run build && bun test __tests__/api` | all pass |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Docs snippets | `cd packages/logixlysia && bun run build && cd ../../apps/docs && bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 |

## Scope

**In scope**:

- `packages/logixlysia/src/adapters/shared.ts` (one helper and one constant, appended near `getPath`)
- `packages/logixlysia/src/posthog.ts` (use the shared helper; no behaviour change)
- `packages/logixlysia/src/sentry.ts`
- `packages/logixlysia/src/datadog.ts`
- `packages/logixlysia/src/adapters/otlp-core.ts`
- `packages/logixlysia/__tests__/adapters/sentry.test.ts`, `datadog.test.ts`, `otlp.test.ts`
- `apps/docs/content/adapters/sentry.mdx`, `datadog.mdx`, `otlp.mdx`
- `.changeset/user-id-for-sentry-datadog-otlp.md` (create)

**Out of scope**:

- A new option to choose the user field. All four adapters read `context.userId`; PostHog keeps its own `distinctIdField` option as is.
- `context.user.id` (the nested form one docs example uses). Reading it as well is a separate decision.
- `user.name`, `user.email` or any other user attribute.
- Axiom, Loki, ClickHouse, Better Stack, the file sink: they keep every field as it is and have no reserved user attribute.
- Making `user.id` on OTLP unconditional: it is a Development-stability name and stays behind `semanticConventions`, like the `gen_ai.*` names.

## Git workflow

- Branch `improve/p19b-288-user-id-attributes` from `origin/main`.
- Conventional Commits, no attribution trailers of any kind. Suggested commits: `refactor(adapters): share the id reader PostHog uses` (move only, tests unchanged), then `feat(adapters): send the request's user id as Sentry user.id, Datadog usr.id and OTLP user.id` with its tests, docs and changeset. The body says why (backends' user views stay empty).
- No mention of AI, agents, assistants, plans or plan numbers anywhere.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do not push, do not open a pull request, do not edit `plans/`.

## Steps

### Step 1: Share the id reader

In `src/adapters/shared.ts`, after `getPath`, add:

```ts
/** Where the docs put the request's user: `log.mergeContext({ userId })`. */
export const USER_ID_PATH = 'context.userId'

/** An id as backends take it: a non-empty string, or a number as a string. */
export const idValue = (value: unknown): string | undefined => {
  if (typeof value === 'string' && value.length > 0) {
    return value
  }
  if (typeof value === 'number') {
    return String(value)
  }
}
```

In `src/posthog.ts`, delete the private `idAt`, import `idValue` and `USER_ID_PATH` from `./adapters/shared`, replace each `idAt(entry, path)` with `idValue(getPath(entry.meta, path))`, and set `DEFAULT_DISTINCT_ID_FIELD = USER_ID_PATH` (or replace its uses with `USER_ID_PATH`; keep whichever reads simpler).

Neither name is exported from a public entry (`src/http.ts` and the adapter entries list their exports explicitly), so the public API does not change.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/posthog.test.ts` → all pass, unchanged. Commit this step on its own.

### Step 2: Write the failing tests

1. `__tests__/adapters/sentry.test.ts`, modelled on `'sends a log envelope to the project envelope endpoint'` (line 88):
   - `'sends context.userId as the user.id attribute'` — log with `{ context: { userId: 'user-42' } }`. Expect the item's `attributes['user.id']` to equal what `toSentryAttribute('user-42')` produces (look at how the existing test asserts a string attribute, e.g. `{ type: 'string', value: ... }`) and `attributes['context.userId']` still present.
   - `'a numeric user id is sent as a string'` — `userId: 42` → `user.id` is the string `'42'`.
   - `'a logged user.id field wins'` — meta `{ context: { userId: 'a' }, user: { id: 'b' } }` → `attributes['user.id']` has value `'b'`.
   - `'no user id, no user.id attribute'` — no context → `Object.hasOwn(attributes, 'user.id')` is `false`.
2. `__tests__/adapters/datadog.test.ts`, modelled on `'sends logs to the v2 intake with status and meta'` (line 74):
   - `'sends context.userId as usr.id'` — expect the event's `usr` to equal `{ id: 'user-42' }` and `context.userId` still present.
   - `'a logged usr object wins'` — meta `{ context: { userId: 'a' }, usr: { id: 'b', name: 'n' } }` → `usr` equals `{ id: 'b', name: 'n' }`.
   - `'no user id, no usr'` — no context → the event has no `usr` key.
3. `__tests__/adapters/otlp.test.ts`, inside `describe('semanticConventions', ...)` (line 635), using its `sentRecord` helper:
   - `'adds user.id from context.userId'` — with `semanticConventions: true`, an attribute `{ key: 'user.id', value: { stringValue: 'user-42' } }` is present; a numeric `42` gives `stringValue: '42'`.
   - `'leaves user.id out when semanticConventions is off'` — with `false`, no `user.id` attribute.
   - The existing rule "a key the record already has is never overwritten" is tested for other keys; add one case for `user.id` only if the file's existing test is per-key.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/sentry.test.ts __tests__/adapters/datadog.test.ts __tests__/adapters/otlp.test.ts` → the new tests that expect the attribute fail; the "no user id" and "off" tests pass.

### Step 3: Send it

1. `src/sentry.ts`, in `envelope`: compute `const userId = idValue(getPath(entry.meta, USER_ID_PATH))` (import `getPath`, `idValue`, `USER_ID_PATH` from `./adapters/shared`). After the attributes object is built, when `userId` is defined and `!Object.hasOwn(attributes, 'user.id')`, set `attributes['user.id'] = toSentryAttribute(userId)`. Setting it after the spread keeps a logged `user.id` field and keeps `namedAttributes` untouched.
2. `src/datadog.ts`, in `toEvent`: compute the same `userId`; when defined and `event.usr === undefined`, set `event.usr = { id: userId }`. Place it before `return event`.
3. `src/adapters/otlp-core.ts`, in `semconvAttributes`: add a candidate after the `exception.*` entries and before `gen_ai.*`:

   ```ts
   ['user.id', userIdValue(flat[USER_ID_PATH])],
   ```

   where `userIdValue` is a small local `(value: FlatValue | undefined) => { const id = idValue(value); return id === undefined ? undefined : { stringValue: id } }` next to `asString`, importing `idValue` and `USER_ID_PATH` from `./shared`. The existing `Object.hasOwn(flat, key)` filter already keeps a record's own `user.id`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters` → all pass, including the new tests.

### Step 4: API snapshots

**Verify**: `cd packages/logixlysia && bun run build && bun test __tests__/api` → pass with no snapshot change. If a snapshot changes only because `idValue` or `USER_ID_PATH` appear in a bundled internal chunk, update it with `bun test --update-snapshots __tests__/api` and check the diff names nothing else; if a public entry gained an export, STOP.

### Step 5: Docs and changeset

- `apps/docs/content/adapters/sentry.mdx`, Payload list (after the **Attributes** bullet, line 78): `- **User** — \`context.userId\` (set with \`log.mergeContext({ userId })\`) is also sent as the \`user.id\` attribute, so Sentry shows the user on the log. A string or a number is sent as a string. A logged \`user.id\` field keeps its own value.`
- `apps/docs/content/adapters/datadog.mdx`, Payload list (after **Attributes**, line 78): `- **\`usr.id\`** — \`context.userId\` is also sent as \`usr.id\`, Datadog's standard user attribute, so user facets work. A \`usr\` object in the record is kept as it is.`
- `apps/docs/content/adapters/otlp.mdx`, the table (lines 90-105): add a row after `exception.stacktrace`: `| \`user.id\` | \`context.userId\`, as a string | Development |`. In the notes below the table, extend the `gen_ai` note or add one: "`user.id` is in development in the OpenTelemetry conventions too."

Create `.changeset/user-id-for-sentry-datadog-otlp.md`:

```md
---
'logixlysia': minor
---

The user ID you merge with `log.mergeContext({ userId })` now reaches more backends under their own user attribute: the Sentry transport sends it as the `user.id` log attribute, the Datadog transport as `usr.id`, and the OTLP and HyperDX transports, with `semanticConventions: true`, as `user.id`. A number is sent as a string. `context.userId` is still sent as before, and a record that already has `user.id` (Sentry, OTLP) or `usr` (Datadog) keeps its own value. If you snapshot a Sentry or Datadog payload, it now has the extra key when a user ID is set.
```

**Verify**: `bun run format && bun run lint` → exit 0. `cd packages/logixlysia && bun run build && cd ../../apps/docs && bun run typecheck` → exit 0.

### Last step: full checks

**Verify**: `bun run check` → exit 0.

## Test plan

- Sentry: 4 new tests; Datadog: 3; OTLP: 2 (Step 2).
- PostHog tests run unchanged after the Step 1 move and must pass without edits.
- Patterns: `sentry.test.ts:88`, `datadog.test.ts:74`, `otlp.test.ts:635`.

## Done criteria

- [ ] `grep -rn "const idAt" packages/logixlysia/src` prints nothing
- [ ] `grep -n "USER_ID_PATH" packages/logixlysia/src/sentry.ts packages/logixlysia/src/datadog.ts packages/logixlysia/src/adapters/otlp-core.ts packages/logixlysia/src/posthog.ts` prints a line in each file
- [ ] `cd packages/logixlysia && bun test __tests__/adapters` reports 0 fail
- [ ] `grep -n "user.id" apps/docs/content/adapters/otlp.mdx apps/docs/content/adapters/sentry.mdx` and `grep -n "usr.id" apps/docs/content/adapters/datadog.mdx` each print a line
- [ ] `.changeset/user-id-for-sentry-datadog-otlp.md` exists with `'logixlysia': minor`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

- The excerpts in "Current state" do not match the live code (beyond plan 258's `toEvent` reshaping in `posthog.ts`).
- A PostHog test fails after Step 1: the move changed behaviour.
- An existing Sentry, Datadog or OTLP test compares a whole payload with `toEqual` and fails only because of the new key. Report which; do not weaken it on a guess.
- One of the three vendor pages linked above no longer names the attribute as quoted.
- A step's verification fails twice after a reasonable fix attempt.

## Maintenance notes

- `USER_ID_PATH` is now the one place the adapters agree on where the user is. If a later change also reads `context.user.id`, change `idValue`'s callers there, not each adapter.
- A reviewer should check the precedence: a record's own `user.id` / `usr` always wins, and `context.userId` is never removed.
- Datadog's `usr.*` and Sentry's `user.*` have more fields (name, email). They are left out on purpose: they are PII the user did not ask to promote.
