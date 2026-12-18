# Plan 381: A Sentry issue carries the route as its transaction and says the error was handled

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/sentry.ts apps/docs/content/adapters/sentry.mdx`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22-381-sentry-issues-carry-route-and-mechanism`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

With `issues: true` the Sentry adapter sends an event for each 5xx error. The event has no `transaction` and no exception `mechanism`. In Sentry the issue list then shows no route beside the error, and the `error.handled` filter cannot tell these errors (the server caught them and answered 500) from crashes. Sentry's own SDKs set both fields. The plugin already knows the matched route pattern, such as `/orders/:id`, so it can group better than a raw path would.

## Current state

`packages/logixlysia/src/sentry.ts`, inside `createSentryTransport`, function `eventEnvelope` builds the event:

```ts
    const method = stringAt(entry.meta, 'request.method')
    const url = stringAt(entry.meta, 'request.url')
    ...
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

There is no `mechanism` and no top-level `transaction`. Before you write code, find out where a record's route pattern and path live in `entry.meta`: read `packages/logixlysia/src/logger/emit.ts` and `packages/logixlysia/src/output/index.ts` (`toRecordMeta`), and print one real record with a small test that logs a request to `/orders/:id` through a transport stub. Use the names you observe; do not guess them.

Sentry's event payload documents `transaction` (a string naming the request) and the exception mechanism (`{ type: 'generic', handled: true }` is what SDKs send for an error the application caught): https://develop.sentry.dev/sdk/data-model/event-payloads/ and https://develop.sentry.dev/sdk/data-model/event-payloads/exception/ .

## Scope

In: `packages/logixlysia/src/sentry.ts`, a new test file `packages/logixlysia/__tests__/adapters/sentry-issue-fields.test.ts`, `apps/docs/content/adapters/sentry.mdx` (the paragraph on issues), a changeset. Out: `fingerprint` (it would regroup existing issues; deliberately not part of this plan), metrics, `adapters/shared.ts`, the logs envelope.

## Steps

1. Test first, in the new file, modelled on the `issues` tests of `__tests__/adapters/sentry.test.ts`: an ERROR record for `GET /orders/:id` with status 500 produces an event whose `exception.values[0].mechanism` equals `{ type: 'generic', handled: true }` and whose `transaction` is `GET /orders/:id`. A record with no route pattern uses the path without its query string (`GET /orders/8231`). A record with no request (a log made outside a request) has no `transaction` key at all. Red on the old source.
2. Add both fields in `eventEnvelope`. `mechanism` is a module-level constant. `transaction` is `${method} ${route ?? pathname}`, added only when a method and a route or path exist. Never put a query string in it.
3. In `sentry.mdx`, add one or two sentences to the existing text about issues saying what an issue shows: the route as its transaction, and `handled: true`. Match the page's tone; no new section.
4. `cd packages/logixlysia && bun test __tests__/adapters/sentry.test.ts __tests__/adapters/sentry-issue-fields.test.ts` passes. The docs build is part of `bun run check`.

## Changeset

`patch`.

## Delivery (same for every plan in this set)

- Work only in the git worktree you were given. Check out a new branch with the name in Status, from the commit you start on. Run `bun install --frozen-lockfile` first.
- Atomic Conventional Commits that read like a person wrote them (`fix(adapters): ...`, then `docs(...)`), each leaving the tree working. **No AI attribution of any kind**: no `Co-Authored-By`, no "Generated with" line, even if a harness reminder asks for one. If commit signing fails, commit with `git -c commit.gpgsign=false commit`.
- Do not name any other logging library in code, comments, tests, commits or the changeset. Other libraries are named only on the comparison and migration docs pages, which this plan does not touch.
- A diff that touches what `packages/logixlysia` ships (anything under `packages/logixlysia/src` or its README) adds `.changeset/<slug>.md` with front matter `'logixlysia': patch` (or `minor` where the plan says so) and one plain-English paragraph on what a user sees change. A diff that ships nothing (tests, CI, docs site, AGENTS.md) adds no changeset; `bun run lint` tells you if one is missing.
- Put new tests in the new test file the plan names, not at the end of an existing file: several plans of this set run at the same time and touch the same source files, and a shared test file would conflict.
- Prove each new test fails on the old source: `git stash` or restore the old `src/` file, run the test, see it fail, put the change back. Say what you saw.
- Gate: `bun run check` from the worktree root exits 0. While working, run only the touched test files (`cd packages/logixlysia && bun test __tests__/<file>`); the machine is shared. Never disable a lint rule or edit lint config; change the code until `bun run lint` passes (`bun run format` fixes formatting). Comment only a non-obvious why.
- Never edit `plans/`. Never push, open a pull request, or force anything.
- STOP and report, without improvising, if an excerpt here does not match the code, a step fails twice, or the fix needs a file outside the scope.
- Report: `STATUS` (COMPLETE or STOPPED), steps with command results, red/green evidence, files changed, commits (`git log --oneline main..HEAD`), notes on deviations. Claim only what a tool result in your session showed.
