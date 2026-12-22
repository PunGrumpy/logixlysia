# Plan 435: PostHog events do not give a user the server's location

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/posthog.ts apps/docs/content/adapters/posthog.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p24-435-posthog-events-do-not-carry-the-servers-location`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

The events transport sends from the server. PostHog's GeoIP step looks up the sender's address and writes `$geoip_*` on the event and on the person, unless the event says `$geoip_disable: true`. PostHog's own Node SDK says so by default (`packages/node/src/client.ts` in `PostHog/posthog-js`: `if (this.options.disableGeoip ?? true)`). This adapter does not, so with the documented `userId` setup each log line moves that person to the data centre's city, over what the browser SDK recorded.

## Current state

`packages/logixlysia/src/posthog.ts` (~line 118), in `createPostHogTransport`:

```ts
      properties: {
        ...flattenMeta(entry.meta),
        ...(sessionId !== undefined && { $session_id: sessionId }),
```

`flattenMeta` runs first so the adapter's own fields win. `createPostHogLogsTransport` in the same file sends OTLP logs, which have no GeoIP step.

## Scope

In: `packages/logixlysia/src/posthog.ts`, the PostHog test file under `packages/logixlysia/__tests__/adapters/`, `apps/docs/content/adapters/posthog.mdx`, a changeset.

Out: the Logs transport, a new option.

## Steps

1. Send `$geoip_disable: true` before the flattened meta, so a `$geoip_disable` or `$ip` in the record wins. When the record has a top-level `$ip` the caller wants a lookup of that address, so leave `$geoip_disable` out.
2. Tests: the default, `$ip` set, `$geoip_disable: false` set.
3. Docs: say that events carry it, why, and how to get a location (`$ip` in the record).

## Changeset

Patch. Say that `$geoip_*` properties holding the server's location stop appearing.

## STOP conditions specific to this plan

- `flattenMeta` renames a key that starts with `$`.

## Maintenance notes

If a `disableGeoip` option is ever asked for, `$geoip_disable` in the record already covers it.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
