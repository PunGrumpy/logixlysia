# Plan 355: Only a release commit skips the changeset check

> **Drift check (run first)**: `git diff --stat e0fb511..HEAD -- scripts/check-changeset.ts scripts/check-changeset.test.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change comes from the plan this one depends on.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: dx · **Depends on**: none
- **Branch**: `improve/p21-355-only-a-release-skips-the-changeset-check`
- **Planned at**: commit `e0fb511`, 2026-12-17

## Why this matters

`scripts/check-changeset.ts` fails a change to shipped code that has no changeset. It steps aside for the release commit, which it recognises by any edit to the changelog: `const isRelease = changed.includes(RELEASE_MARKER)`. Reproduced in a scratch clone: a change to `src/otlp.ts` alone exits 1; add one trailing space to `packages/logixlysia/CHANGELOG.md` and it exits 0. Such a change ships with no version bump and no changelog entry.

## Current state

`changesets/action` runs `changeset version`, which raises `version` in `packages/logixlysia/package.json` and adds a `## <version>` heading to the changelog, in one commit. `scripts/check-changeset.test.ts` builds a throwaway git repo per test and has helpers `write`, `writeManifest`, `commit`, `expectPass`, `expectMissingChangeset`. Its release test is near line 202.

## Scope

In: those two files. Out: the workflows, `sync-lockfile-versions.ts`. No changeset.

## Steps

1. Tests first: shipped source plus a changelog edit with the version unchanged fails; shipped source plus a raised version without the matching changelog heading fails; a real release (version raised, `## <new version>` added) passes. The first two pass today, so they must go red.
2. Treat the diff as a release only when the manifest's `version` differs from the base's and the working tree's changelog has a line `## <that version>`. Reuse `parseManifest` and the manifest the script already reads.
3. Replay the last release: with `CHANGESET_BASE=e0fb511^` on a checkout of `e0fb511`, the script exits 0.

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
