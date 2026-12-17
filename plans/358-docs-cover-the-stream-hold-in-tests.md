# Plan 358: The testing docs say a streamed response logs when its body is read, and the skill covers 6.19

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- apps/docs/content/features/testing.mdx skills/logixlysia/SKILL.md apps/docs/content/comparison.mdx`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: docs · **Depends on**: none
- **Branch**: `improve/p21-358-docs-cover-the-stream-hold-in-tests`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

Since 6.19.0 a returned event stream (`text/event-stream`, `application/x-ndjson`, or a response with the `x-vercel-ai-ui-message-stream` header, without a `content-encoding`) writes its access line when its body ends. In a test, `await app.handle(request)` followed by `memory.last()` finds nothing until the body is read. Reproduced: 0 records before `await response.text()`, 1 after. Someone upgrading sees a test break with no explanation on the testing page or in the agent skill.

The skill also misses three 6.19 options. And the migration page's title puts the name of another library in the sidebar of every docs page and in `llms.txt`; the maintainer wants that name only inside the comparison and migration pages.

## Scope

In: `apps/docs/content/features/testing.mdx`, `skills/logixlysia/SKILL.md` sections 7 and 16, the `title` and `description` front matter of `apps/docs/content/comparison.mdx` and of the migration page next to it (`migration-*.mdx`), and docs tests that pin those titles. Out: the migration page's slug and body, package source. No changeset.

## Steps

1. Testing page: a short section "Streamed Responses" with a compiled sample that reads the body with `await response.text()` before asserting. Say which responses are held, and that a handler's own `log.info` lines are written at once. Check both claims with a script against the source before writing them.
2. Skill section 16: the same in two sentences. Section 7: one sentence each on `createOtlpTransport({ compression: 'gzip' })` and its environment variables, on Datadog's 1 MB trim and `logixlysiaTrimmedFields`, and on PostHog's `sessionIdField` and `uuid`. Take names and defaults from the source, not from this plan.
3. Front matter: migration page title `Migrating to Logixlysia`, with a description that does not name the other library; comparison description `How Logixlysia compares to other loggers for Elysia`. The first line of the migration page's body must still say which library it is for; add one sentence if it does not. `grep -rn` for the old title and update links that show it as text.
4. `bun run check`, then build the docs (`bunx turbo run build --filter=docs`) and confirm in the output that the sidebar shows the new title and the sample compiled.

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
