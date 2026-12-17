# Plan 377: Only a version bump counts as a release in the changeset check

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat e0fb5114..HEAD -- scripts/check-changeset.ts scripts/check-changeset.test.ts packages/logixlysia/bunfig.toml`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx
- **Planned at**: commit `e0fb5114`, 2026-12-17

## Why this matters

The check skips a change that touches `packages/logixlysia/CHANGELOG.md`, because a release commit deletes the changesets. Any hand edit of that file also skips it, so a source change beside a changelog correction ships with no release note. Such a hand edit has happened (`c37b2913`). Deferred by set C of the twentieth pass.

## Current state

`scripts/check-changeset.ts:78`: `const isRelease = changed.includes(RELEASE_MARKER)`. `changedManifestFields(base)` compares the manifest with the base and leaves out the fields in `UNSHIPPED_FIELDS`, `version` among them. `scripts/check-changeset.test.ts:196` covers the release commit in a temporary repository.

`packages/logixlysia/bunfig.toml` says "`src/helpers/otel-api.ts` for lines (84.6%)" is the weakest file. Plan 333 measured it at 100%.

## Scope

**In scope**: the script, its test, the comment in `bunfig.toml`. **Out of scope**: the thresholds themselves, the changeset rules. No changeset of its own.

## Steps

1. Test first: a source change plus an edit to `CHANGELOG.md` with an unchanged `version` fails; the existing release test still passes (make it bump `version` if it does not).
2. Treat a change as a release only when the changelog changed and the manifest's `version` differs from the base.
3. Run `cd packages/logixlysia && bun run test` and correct the comment in `bunfig.toml` with the weakest file for lines and for functions it prints.

## Done criteria

- [ ] The new test fails on the old script
- [ ] `bun run check` exits 0 from the repository root
- [ ] `git status --short` and `git diff --stat origin/main` list no file outside the scope

## STOP conditions

- The release commit on `main` (`e0fb5114`) would fail the new check: run it with `CHANGESET_BASE=e0fb5114~1` on a checkout of `e0fb5114`.
- A verification fails twice after a reasonable fix.

## Maintenance notes

The `changeset version` command must keep writing both files in one commit.

## Git workflow

- Branch `improve/p21b-377-only-a-release-skips-the-changeset-check` from `origin/main`. Conventional Commits subjects such as `fix(output): handle empty log paths`, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
- A change to `packages/logixlysia/src` needs `.changeset/<slug>.md` with the front matter line `'logixlysia': patch` and one or two plain sentences for the changelog.
