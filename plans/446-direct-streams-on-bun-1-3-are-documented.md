# Plan 446: the docs name the direct stream that Bun 1.3 repeats without end

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- apps/docs/content/features/formatting.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: docs · **Depends on**: 447 (same page)
- **Branch**: `improve/p24-446-direct-streams-on-bun-1-3-are-documented`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

A handler that returns `new Response(new ReadableStream({ type: 'direct', … }))` as `text/event-stream`, `application/x-ndjson` or an AI SDK UI stream hangs the whole process on Bun 1.3.14 once the plugin is on. The plugin reads such a body to log its real end. On that Bun, a JavaScript reader calls a direct stream's `pull` again on every read: a bare `getReader()` loop with no plugin made 231,651 calls in 0.7 s, and `for await`, `pipeThrough` and `tee` do the same. On Bun 1.4.5 it is called once and everything works.

A code fix was looked at and rejected: from JavaScript a direct stream looks the same as any other (same prototype, no own keys, same `Bun.inspect`), so the only fix is to stop wrapping every stream on 1.3, which would take the true duration and mid-stream errors from every SSE and AI response there.

## Current state

`liveStreamBody` and `observeBody` in `packages/logixlysia/src/index.ts` (~line 275 to 345). `apps/docs/content/features/formatting.mdx` (~line 41) describes when a streamed response is logged. `apps/docs/content/adapters/overview.mdx` already gives advice for Bun 1.3.

## Scope

In: `apps/docs/content/features/formatting.mdx`, the comment above `liveStreamBody` (one sentence, so that the next reader does not look for the check again).

Out: any change to what the code does.

## Steps

1. Find the first Bun release where a direct stream is pulled once: `npm i bun@<version>` in a new empty folder outside the repository, a five-line probe with a hard limit on the number of reads, and a search by halves between 1.3.14 and 1.4.5.
2. Docs: one short paragraph. Which streams, which Bun versions, what happens, and what to do: update Bun, return a generator with `sse()`, or use an ordinary `ReadableStream`. Run the ordinary-stream form and the generator form against a real server on 1.3.14 and say in the report what the client got.

## Changeset

None: a comment and a docs page.

## STOP conditions specific to this plan

- You find a way to recognise a direct stream without reading it. Report it instead of writing the docs.

## Maintenance notes

Remove the paragraph when the lowest supported Bun is past the fixed release.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
