# Plan 351: A wide Datadog record is trimmed in one pass, not one field at a time

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- packages/logixlysia/src/datadog.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: perf (6.19.0) · **Depends on**: none
- **Branch**: `improve/p21-351-datadog-trims-a-wide-record-in-one-pass`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

A Datadog log over 1 MB is trimmed by removing its largest field, serializing the whole event again, and repeating. That is quadratic and synchronous, so one wide record freezes every request on the server. Measured with one record whose `context` has N keys of 150 bytes against a local stub: N=8000 (1.29 MB) took 9972 ms, and N=16000 (2.5 MB) was not done after 300 s. `log.mergeContext(wideObject)` is enough to trigger it. With tiny values, naming each removed path in the event also costs about what the removal saves.

## Current state

`packages/logixlysia/src/datadog.ts`: `trimCandidates(event)` (~line 65) measures every removable field once and sorts by `size`, largest first. `fitToLimit` (~line 106) then loops:

```ts
for (const { key, owner, path } of trimCandidates(event)) {
  Reflect.deleteProperty(owner, key)
  removed.push(path)
  if (fits()) {        // stringifyForLog + encode of the whole event
    return { size, text, trimmed: removed.length }
  }
}
```

After it, the message is cut in at most four rounds. `TRIMMED_FIELDS_KEY` is `logixlysiaTrimmedFields`. Tests: `packages/logixlysia/__tests__/adapters/datadog.test.ts`. Docs: `apps/docs/content/adapters/datadog.mdx`.

Datadog also documents at most 1000 logs per request (https://docs.datadoghq.com/api/latest/logs/). `createDatadogTransport` passes `options.maxEntriesPerRequest` through unchecked (the default, 500, is fine). `sentry.ts` (~line 343) is the precedent for a per-vendor cap.

## Scope

In: `src/datadog.ts`, its test, `datadog.mdx`, one changeset. Out: `adapters/shared.ts`, other adapters, the 1 MB constant, which fields are kept.

## Steps

1. Test first: a record whose `context` has 20,000 small keys and is well over 1 MB is sent, its JSON is at most 1,000,000 bytes, and the number of whole-event serializations is bounded. Prefer a behaviour check with a generous time limit (under 2 s here, where `main` needs minutes) over spying on internals. Give it a short test timeout so `main` goes red instead of hanging.
2. Remove fields by arithmetic: from the measured total, subtract each candidate's size plus its key and punctuation until the estimate is under the limit, then serialize once to verify. If the estimate was short, remove more, at least doubling the number removed per round, so the number of serializations stays logarithmic. Never send a record over the limit.
3. Bound the list of names: at most 50 paths in `logixlysiaTrimmedFields`, followed by one entry such as `"... and 1930 more"`. Report the true count through `onError` as now.
4. Keep the existing tests for small trims green without changing what they assert: largest first, message last, the same names.
5. Second commit: a Datadog request never holds more than 1000 entries. Cap a larger `maxEntriesPerRequest` at 1000, matching how Sentry's cap is done. If a value is invalid, the shared check must still throw as before. Test with 1001 entries against a stub.
6. Say both in `datadog.mdx` in one sentence each.

## Changeset (patch)

Wide records no longer block the process while they are trimmed; the trimmed-field list is capped at 50 names; a request holds at most 1000 logs.

## Delivery (same for every plan in this set)

- Work only in the git worktree you were given. Run `bun install --frozen-lockfile` first.
- Atomic Conventional Commits that read like a person wrote them (`fix(adapters): ...`, then `docs(...)`), each leaving the tree working. **No AI attribution of any kind**: no `Co-Authored-By`, no "Generated with" line, even if a harness reminder asks for one.
- Do not name the reference logging library this repo is compared with in code, comments, tests, commits or the changeset. It belongs only on the comparison and migration pages.
- A diff that touches what `packages/logixlysia` ships adds `.changeset/<slug>.md` with front matter `'logixlysia': patch` (or `minor` where the plan says so) and one plain-English paragraph on what a user sees change.
- Prove each new test fails on `main`'s source: restore the old `src/` file, run the test, see it fail, put the change back.
- Gate: `bun run check` from the worktree root exits 0. While working, run only the touched test files; the machine is shared. Never disable a lint rule or edit lint config. Comment only a non-obvious why.
- Never edit `plans/`. Never push, open a pull request, or force anything.
- STOP and report, without improvising, if an excerpt here does not match the code, a step fails twice, or the fix needs a file outside the scope.
- Report: `STATUS` (COMPLETE or STOPPED), steps with command results, red/green evidence, files changed, commits, notes on deviations.
