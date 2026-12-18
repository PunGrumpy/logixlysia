# Plan 398: Datadog logs carry the commit and repository, and a server error carries `error.kind`

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/datadog.ts apps/docs/content/integrations/datadog.mdx`. A mismatch with the excerpts below is a STOP condition.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: direction (feature) · **Depends on**: none
- **Branch**: `improve/p22b-398-datadog-logs-carry-git-tags-and-error-kind`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

Datadog links a log's stack trace to source code when the log carries the tags `git.commit.sha` and `git.repository_url`, and Error Tracking groups logs into issues by `error.kind` together with `error.message` or `error.stack`. The Datadog adapter sends neither. `deploymentEnricher` already puts the commit on the record as `context.deployment.commit`, and the adapter ignores it, so a user must write both tags by hand in `tags`.

**Verify before you write code.** These two requirements come from reading, not from a Datadog account. Confirm each against Datadog's own documentation (Source Code Integration: the two tag names and the `DD_GIT_COMMIT_SHA` / `DD_GIT_REPOSITORY_URL` variables; Error Tracking for logs: which attributes it needs) with the documentation tools you have. Put the URLs you read in the report. If Datadog's docs disagree with this plan on a name, follow the docs and say so. If you cannot reach them at all, STOP.

## Current state

`packages/logixlysia/src/datadog.ts`:

- `renderTags(tags)` (~224) builds `ddtags` once at creation from `DD_TAGS`, then `DD_ENV`, then `DD_VERSION`, then the `tags` option, later sources winning per key.
- `toEvent(entry)` (~315) spreads `entry.meta` into the event, so a logged error arrives as root `error: { name, message, stack?, ... }`. A client error (4xx) has no stack (`src/utils/error.ts:~347`). `log.error(new HttpError(404))` writes level `ERROR` with an `error` and status 404.
- `src/enrichers.ts:~419` `deploymentEnricher` writes `context.deployment.commit` from `COMMIT_SHA`, `GITHUB_SHA` or `VERCEL_GIT_COMMIT_SHA`.
- `src/sentry.ts` has an `issues` option that already decides "this is a server error": read its rule and use the same one.
- Tests: `__tests__/adapters/datadog.test.ts`. Docs: `apps/docs/content/integrations/datadog.mdx` (check the real path with `ls apps/docs/content/integrations`).

## Scope

In: `src/datadog.ts`, its test file, the Datadog docs page, the comparison page only if a row about Datadog becomes wrong (`grep -n -i datadog apps/docs/content/comparison.mdx`), a changeset. Out: the enrichers, other adapters, the trim logic, the `tags` option's precedence.

## Steps

1. Tests first.
   - Tags: with `DD_GIT_COMMIT_SHA` and `DD_GIT_REPOSITORY_URL` set, `ddtags` holds both. Without them, a record with `context.deployment.commit` gets `git.commit.sha` for that record. The repository URL falls back to `GITHUB_SERVER_URL` + `/` + `GITHUB_REPOSITORY`, then to Vercel's `VERCEL_GIT_PROVIDER` / `VERCEL_GIT_REPO_OWNER` / `VERCEL_GIT_REPO_SLUG` when the provider is `github`, `gitlab` or `bitbucket`. An explicit `tags: { 'git.commit.sha': ... }` wins. A URL with credentials in it (`https://user:token@host/...`) is sent without them.
   - `error.kind`: a 500 with a thrown `Error` gets `error.kind` equal to the error's name; an error logged with no status gets it; a 404 `HttpError` logged at `ERROR` does not; an `error.kind` the user already set is kept.
2. Implement both. Read the environment once at creation, like `renderTags` does. Add no new option unless a test above cannot pass without one; if you add one, document it and make the changeset `minor`.
3. Docs: a short section on the Datadog page with the variable names and the fallbacks, and what gets `error.kind`.

## Changeset (patch, or minor if an option was added)

Say what a Datadog user sees: stack traces link to source when the commit and repository are known, and server errors group in Error Tracking.

## STOP conditions specific to this plan

- Datadog's documentation says a log needs something other than these attributes, and providing it would change the event's shape for existing users.
- Setting `error.kind` would open an Error Tracking issue for client errors.

## Delivery

Follow the Delivery section of `plans/390-trace-and-span-ids-are-not-masked-as-cards.md`. It is the same for every plan in this set.
