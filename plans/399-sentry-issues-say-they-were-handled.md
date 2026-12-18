# Plan 399: A Sentry issue opened by the adapter carries an exception mechanism

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/sentry.ts`. A mismatch with the excerpt below is a STOP condition.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: direction (small feature) · **Depends on**: none
- **Branch**: `improve/p22b-399-sentry-issues-say-they-were-handled`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

With `issues: true` the Sentry adapter sends an `event` item for a server error. Its exception has no `mechanism`, so Sentry cannot tell whether the error was handled, and its `error.handled` and `error.unhandled` filters and the handled badge do not apply to these issues.

**Verify before you write code.** Confirm the `mechanism` object's fields (`type`, `handled`) in Sentry's event payload documentation (the Exception Interface) with the documentation tools you have, and put the URL in the report. If the docs describe it differently, follow the docs.

## Current state

`packages/logixlysia/src/sentry.ts:252-262`:

```ts
const event = {
  event_id: eventId,
  exception: {
    values: [
      {
        type: stringAt(entry.meta, 'error.name') ?? 'Error',
        value: stringAt(entry.meta, 'error.message') ?? defaultBody(entry),
        ...(frames.length > 0 && { stacktrace: { frames } })
      }
    ]
  },
```

Tests: `__tests__/adapters/sentry.test.ts`. Docs: the Sentry integration page under `apps/docs/content/integrations`.

## Scope

In: `src/sentry.ts`, its test file, the Sentry docs page, a changeset. Out: log items, trace metrics, grouping or fingerprints, the rule for which records open an issue.

## Steps

1. Test first, red on `main`'s source: the event item's `exception.values[0].mechanism` equals `{ type: 'generic', handled: true }`.
2. Add it. `handled: true` is the choice: the plugin caught the error and answered the client. Say so in one sentence on the docs page, so a user who filters on unhandled errors knows these are not among them.

## Changeset (patch)

Say that issues opened by the Sentry adapter are now marked as handled errors.

## Delivery

Follow the Delivery section of `plans/390-trace-and-span-ids-are-not-masked-as-cards.md`. It is the same for every plan in this set.
