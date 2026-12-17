# Plan 359: On Vercel the plugin finds the request's `waitUntil` by itself

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- packages/logixlysia/src/index.ts apps/docs/content/configuration.mdx`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW-MED · **Category**: feature · **Depends on**: none
- **Branch**: `improve/p21-359-vercel-wait-until-is-found-on-its-own`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

Adapters send in batches. A Vercel function freezes after its response, so whatever is still buffered is lost, silently, unless the app passes `waitUntil` from `@vercel/functions`. Vercel publishes the current request's `waitUntil` on a global that its own package reads: `globalThis[Symbol.for('@vercel/request-context')]?.get?.()?.waitUntil`. Reading it needs no dependency and no setting. The option has been listed as open since the nineteenth pass.

## Current state

`packages/logixlysia/src/index.ts`: `handOffFlush` (~line 617) and `forkJob` (~line 1138) both read `options.config?.waitUntil` and do nothing when it is unset. Both already catch a throwing `waitUntil` and report it with `reportWaitUntilError`. Docs: `### waitUntil` in `apps/docs/content/configuration.mdx`, "Serverless delivery" in `skills/logixlysia/SKILL.md` section 7, the "Serverless delivery" row of `comparison.mdx`, and the paragraph and sample about `waitUntil` on the migration page next to it.

## Scope

In: `src/index.ts`, a small helper file in `src/helpers/`, tests, those docs, a changeset. Out: other platforms, the flush itself, any new option.

## Steps

1. Tests with a stubbed global, removed again in `afterEach`: with the option unset and the global present, one request hands over one promise, and the transport has received the line once that promise settles; `runJob` and `log.fork()` do the same; a configured `waitUntil` wins and the global's is not called; with no global nothing is flushed per request; a `get` that throws or returns junk never fails the request.
2. Helper `platformWaitUntil()`: reads the symbol on every call, because the context belongs to one request, checks each step's type without a cast that lint rejects, and returns `undefined` on anything unexpected. Call `waitUntil` on its context object, so a method that uses `this` works.
3. Use `options.config?.waitUntil ?? platformWaitUntil()` at both sites. When the flush runs after the response was sent (a streamed body, `onAfterResponse`), the context may already be gone. Check where `handOffFlush` runs and say in the docs what is covered.
4. Docs: passing `waitUntil` is not needed on Vercel. Each request then flushes on its own, so batches are smaller; to keep batching, pass `waitUntil: () => {}`. Keep the option documented for other platforms. The stub is not Vercel: write nothing that claims a live test.

## Changeset (minor)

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
