# Plan 204: The Datadog adapter reads `DD_ENV`, `DD_VERSION` and `DD_TAGS`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/datadog.ts packages/logixlysia/__tests__/adapters/datadog.test.ts apps/docs/content/adapters/datadog.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

Datadog deployments usually set `DD_ENV`, `DD_SERVICE` and `DD_VERSION` on every container so that logs, traces and deployment views line up by the `env`, `service` and `version` tags. This adapter reads `DD_API_KEY`, `DD_SITE`, `DD_SERVICE` and `DD_HOSTNAME` and ignores the rest: tags come only from the `tags` option. A probe on `bada614` with `DD_ENV=prod DD_VERSION=1.2.3 DD_TAGS=team:core` sent events with no `ddtags` at all. The Sentry adapter in this library already reads `SENTRY_ENVIRONMENT` and `SENTRY_RELEASE`. After this plan the Datadog adapter tags events from the three variables, and the `tags` option still wins.

## Current state

`packages/logixlysia/src/datadog.ts:73-92`:

```ts
  const site = options.site ?? envString('DD_SITE') ?? DEFAULT_SITE
  const configuredService = options.service ?? envString('DD_SERVICE')
  const hostname = options.hostname ?? envString('DD_HOSTNAME')
  const source = options.source ?? DEFAULT_SOURCE
  const ddtags = Object.entries(options.tags ?? {})
    .map(([key, value]) => `${key}:${value}`)
    .join(',')

  const toEvent = (entry: LogEntry): Record<string, unknown> => {
    const event: Record<string, unknown> = {
      ...entry.meta,
      ddsource: source,
      message: defaultBody(entry),
      service: configuredService ?? recordService(entry) ?? DEFAULT_SOURCE,
      status: entry.level.toLowerCase(),
      timestamp: entry.timestamp.toISOString()
    }
    if (ddtags) {
      event.ddtags = ddtags
    }
```

`envString` (from `./adapters/shared`) returns an environment variable's value, or `undefined` when it is unset or empty. The option's JSDoc, line 48: `/** Tags rendered into \`ddtags\` as \`key:value,key2:value2\`. */`.

Docs, `apps/docs/content/adapters/datadog.mdx`: an environment table at lines 44-47 (`DD_API_KEY`, `DD_SITE`, `DD_SERVICE`, `DD_HOSTNAME`) and an options table whose `tags` row is at line 65.

Tests: `packages/logixlysia/__tests__/adapters/datadog.test.ts`, using `stubFetch` and `stubEnv` from `__tests__/adapters/helpers.ts`.

Datadog's own documentation was not consulted for this plan. The `ddtags` wire format (`key:value` pairs joined by commas) is what the adapter already sends. Agents and tracers differ on whether `DD_TAGS` is separated by commas or spaces, so this plan accepts both.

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

- `packages/logixlysia/src/datadog.ts`
- `packages/logixlysia/__tests__/adapters/datadog.test.ts`
- `apps/docs/content/adapters/datadog.mdx`
- `.changeset/datadog-env-tags.md` (create)

**Out of scope** (do NOT touch):

- The `service` resolution and `DD_SERVICE`.
- A top-level `env` or `version` attribute on the event. Tags only.
- Trace-id correlation fields.

## Git workflow

- You are already on branch `feat/datadog-env-tags` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/datadog-env-tags.md` with exactly this shape, the bump being `minor`:

  ```md
  ---
  'logixlysia': minor
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing tests

In `datadog.test.ts`, with `stubEnv`, assert on the `ddtags` of the event the stubbed `fetch` received:

| Environment | `tags` option | Expected `ddtags` |
| --- | --- | --- |
| `DD_ENV=prod`, `DD_VERSION=1.2.3` | none | `env:prod,version:1.2.3` |
| `DD_TAGS=team:core,tier:1` | none | `team:core,tier:1` |
| `DD_TAGS=team:core tier:1` (space separated) | none | `team:core,tier:1` |
| `DD_TAGS=team:core`, `DD_ENV=prod` | `{ region: 'eu' }` | `team:core,env:prod,region:eu` |
| `DD_ENV=prod`, `DD_TAGS=env:staging` | none | `env:prod` (the dedicated variable wins over the same key in `DD_TAGS`) |
| `DD_ENV=prod` | `{ env: 'canary' }` | `env:canary` (the option wins) |
| none of the three | none | no `ddtags` key on the event (unchanged) |
| `DD_TAGS=standalone` (no colon) | none | `standalone` |

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/datadog.test.ts` → the cases that set a variable fail; the "none" case passes.

### Step 2: Build the tags once, at creation

In `createDatadogTransport`, replace the `ddtags` expression with a small module-private function that returns the rendered string. Use a `Map` keyed by tag key, filled in this order so that later sources replace earlier ones and the rendered order is the insertion order:

1. each entry of `DD_TAGS`, split on commas and whitespace, empty pieces skipped; the key is the text before the first `:` (the whole piece when there is no colon);
2. `env` from `DD_ENV` and `version` from `DD_VERSION`, when set;
3. each entry of `options.tags`.

A key that is set again keeps its original position with the new value, which is what `Map.set` does. Render `key:value`, or the bare piece for a tag without a colon, joined by `,`. Update the `tags` option's JSDoc to name the three variables and say the option wins per key.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/datadog.test.ts` → all pass.

### Step 3: Docs

In `datadog.mdx` add `DD_ENV`, `DD_VERSION` and `DD_TAGS` rows to the environment table (not required; what each becomes in `ddtags`), and extend the `tags` option row: merged over the tags from those variables, the option winning per key.

**Verify**: `grep -c "DD_ENV\|DD_VERSION\|DD_TAGS" apps/docs/content/adapters/datadog.mdx` → at least `3`.

### Step 4: Changeset and full check

The changeset must say that an app with these variables set now sends the tags, which it did not before.

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- Eight cases in `datadog.test.ts`, as in the Step 1 table. Pattern: the existing `DD_SERVICE` and `tags` tests in that file.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The eight cases pass; those that set a variable failed before Step 2
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- An existing test asserts that `DD_ENV`, `DD_VERSION` or `DD_TAGS` is ignored.

## Maintenance notes

- Tags are read once, when the transport is created, like every other environment variable in the adapters.
- If Datadog's documentation turns out to require a different `DD_TAGS` grammar (quoted values, for example), the parsing function is the one place to change.
