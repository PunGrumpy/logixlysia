# Plan 364: The workflow that never redeploys the docs is removed

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- .github/workflows/docs-redeploy.yml .github/workflows/release.yml`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: dx · **Depends on**: none
- **Branch**: `improve/p22-364-remove-the-docs-redeploy-workflow`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

`.github/workflows/docs-redeploy.yml` runs on `release: published` and calls a Vercel deploy hook. It has not run since 2026-08-22, though 6.18, 6.19 and 6.20 were released after that: the release is created with `GITHUB_TOKEN`, and GitHub does not start workflows for events made with that token. The repository has no `VERCEL_DEPLOY_HOOK_DOCS` secret either, so a run would take the file's own skip path. The docs are deployed by the `deploy-docs` job in `release.yml`, which worked in the last release run. The dead file reads like a second deploy path and misleads whoever maintains the release flow.

## Current state

- `.github/workflows/docs-redeploy.yml`: read it and confirm it does only what is described above (trigger on a published release, skip when the secret is missing, call the hook).
- `.github/workflows/release.yml`: has a `deploy-docs` job. Do not edit it.
- Search for other mentions: `grep -rn "docs-redeploy\|VERCEL_DEPLOY_HOOK_DOCS" --include='*' . --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=plans`.

## Scope

In: delete `.github/workflows/docs-redeploy.yml`; fix any mention the search finds in `.github/CONTRIBUTING.md`, `apps/docs/README.md` or other docs. Out: `release.yml` and every other workflow. No changeset.

## Steps

1. Run the search and read the workflow. STOP if the file does anything beyond what is described.
2. Delete the file with `git rm` and update the mentions so the docs name `release.yml`'s `deploy-docs` job as the one deploy path.
3. `bun run lint` exits 0 and the search prints nothing outside `plans/`.

## Maintenance notes

If a deploy-hook secret exists at the organisation or environment level, the hook on the Vercel side can be deleted too; that is the maintainer's step.

## Changeset

None: nothing the package ships changes.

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
