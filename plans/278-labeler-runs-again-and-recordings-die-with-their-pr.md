# Plan 278: The labeler runs on every pull request again, and a recording published after its PR closed is deleted

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- .github/workflows/labeler.yml .github/workflows/terminal-recording.yml .github/workflows/terminal-recording-cleanup.yml` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx (ci)
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

Two CI workflows misbehave on every pull request.

1. The `🤖 Automatic Labeler` workflow has not run once since 2026-12-04. All 149 runs since then end in `startup_failure` with GitHub's message "GitHub restricts `pull_request_target` on public repositories by default. To allow the event trigger, configure an Actions policy." Pull requests get no `docs` / `source` / `test` labels and no `conflict` label, and every PR shows a red run.
2. The terminal-recording workflow publishes a `recording-pr-<N>` pre-release. A cleanup workflow deletes it when the PR closes, but when the PR is merged while the recording is still uploading, cleanup finds nothing and the upload finishes after it. Ten such pre-releases from merged or closed PRs exist today (`recording-pr-809`, `799`, `788`, `778`, `776`, `772`, `767`, `760`, `751`, `749`), each holding a GIF, MP4 and PNG, until the weekly sweep deletes releases older than 14 days.

After this plan the labeler runs on `pull_request` and labels the PR, and the recording publish step deletes its own pre-release when the PR is no longer open by the time the upload ends.

## Current state

**The labeler.** `.github/workflows/labeler.yml` (whole file):

```yaml
name: 🤖 Automatic Labeler

on:
  pull_request_target:

permissions:
  contents: read
  pull-requests: write

jobs:
  labeler:
    name: 🔖 Label Issues and Pull Requests
    runs-on: ubuntu-latest
    steps:
      - name: 🔖 Add Labels
        uses: actions/labeler@bf12e9b00b37c5c0ca2b87b79b2daf7891dbda13 # v7.0.0
      - name: 😵 Check Conflicts
        uses: mschilde/auto-label-merge-conflicts@3fdaf1c8b3f8e5b0f88753d9cb3c9c779370b3ef # master
        with:
          CONFLICT_LABEL_NAME: 'conflict'
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          MAX_RETRIES: 5
          WAIT_MS: 5000
```

Evidence (read at planning time):

- `gh run list --workflow labeler.yml --limit 200 --json conclusion,createdAt` → every run from `2026-12-04T02:07:22Z` on is `startup_failure`; the last `success` runs are on 2026-12-01 (Dependabot branches).
- `gh run view 48507080781` → "This run likely failed because of a workflow file issue"; the run page shows the `pull_request_target` restriction message quoted above.
- `gh api repos/PunGrumpy/logixlysia/actions/permissions` → `{"enabled":true,"allowed_actions":"all","sha_pinning_required":false}`, so no action allow-list is the cause.
- Every PR in the last 40 comes from a branch of this repository (authors `PunGrumpy`, `app/mintlify`, `dependabot`), so a `pull_request` run gets a token that can write labels. Dependabot runs get a read-only token unless the workflow asks for more; the workflow's top-level `permissions:` block asks for `pull-requests: write`.

The label rules live in `.github/labeler.yml` (not a workflow; out of scope). `actions/labeler` reads the PR's changed files and the head branch name through the API, so it needs no checkout.

**The recording publish job.** `.github/workflows/terminal-recording.yml:117-165`:

```yaml
  publish:
    name: 📦 Publish recording to pre-release
    needs: record
    if: github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      # actions:read lets `gh run download` fetch this run's artifact without
      # a third-party download action; contents:write manages the release.
      actions: read
      contents: write
    env:
      GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      # No checkout in this job: point gh at the repo explicitly so it does
      # not fall back to reading a git remote.
      GH_REPO: ${{ github.repository }}
      ARTIFACT_NAME: logixlysia-demo-${{ github.event.pull_request.number }}
      PR_NUMBER: ${{ github.event.pull_request.number }}
      HEAD_SHA: ${{ github.event.pull_request.head.sha }}
    outputs:
      gif-url: ${{ steps.release.outputs.gif-url }}
      mp4-url: ${{ steps.release.outputs.mp4-url }}
      png-url: ${{ steps.release.outputs.png-url }}
    steps:
      - name: ⬇️ Download recording artifact
        run: gh run download "${GITHUB_RUN_ID}" --name "${ARTIFACT_NAME}" --dir dist
      - name: 📦 Upload assets to recording pre-release
        id: release
        run: |
          set -euo pipefail
          tag="recording-pr-${PR_NUMBER}"
          base_url="https://github.com/${GITHUB_REPOSITORY}/releases/download/${tag}"
          if gh release view "$tag" >/dev/null 2>&1; then
            gh release upload "$tag" \
              dist/logixlysia-demo.gif dist/logixlysia-demo.mp4 dist/logixlysia-demo.png --clobber
          else
            gh release create "$tag" \
              ...
          fi
          {
            echo "gif-url=${base_url}/logixlysia-demo.gif"
            echo "mp4-url=${base_url}/logixlysia-demo.mp4"
            echo "png-url=${base_url}/logixlysia-demo.png"
          } >> "$GITHUB_OUTPUT"
```

The `comment` job (`terminal-recording.yml:167-219`) has `needs: [record, publish]` and upserts a PR comment with the three URLs.

**The cleanup.** `.github/workflows/terminal-recording-cleanup.yml:21-36` runs on `pull_request: types: [closed]` and deletes `recording-pr-<N>` if `gh release view` finds it, else prints `No release for $TAG, nothing to clean`. A second job sweeps releases older than 14 days every Monday.

**The race, observed for PR #809.** The recording run for its branch ran 07:54:13 to 07:56:24 UTC on 2026-12-10. The release's `createdAt` is 07:55:45 (`gh release create` makes a draft, uploads three assets, then publishes). The PR merged at 07:55:46. The cleanup run `48499913159` logged `No release for recording-pr-809, nothing to clean` at 07:55:54, while the release was still a draft. The upload then finished and published it. Checking the PR state before `gh release create` would not have helped: the PR was still open at 07:55:45. The check has to come after the upload.

## Commands you will need

Run from the repository root.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Parse a workflow | `python3 -c "import yaml; yaml.safe_load(open('<file>'))" && echo ok` | `ok` |
| Workflow linter, if present | `command -v actionlint && actionlint <files>` | no output (skip if `command -v` prints nothing) |
| Shell check of a step, if present | `command -v shellcheck` | a path, or nothing (then skip) |
| Every check | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `.github/workflows/labeler.yml` (the trigger only)
- `.github/workflows/terminal-recording.yml` (the `publish` job's release step and outputs, and the `comment` job's `if`)

**Out of scope** (do NOT touch, even though they look related):

- `.github/labeler.yml` (the label rules).
- `.github/workflows/terminal-recording-cleanup.yml`: its close-time delete and weekly sweep stay as they are; the fix belongs in the step that creates the release.
- The repository's Actions policy (a settings change, not a file). Do not change any repository or organization setting with `gh api`.
- Deleting the ten existing stale `recording-pr-*` releases. The weekly sweep removes them; deleting releases is not this change.
- Every other workflow, `plans/**`, `package.json`, `bun.lock`, lint config.

## Git workflow

- Branch `improve/p19b-278-ci-labeler-and-recordings` from `origin/main` (`git switch -c improve/p19b-278-ci-labeler-and-recordings origin/main`). If your dispatcher already created it, stay on it.
- Two commits, one per workflow, Conventional Commits, lower case after the colon, body in plain prose wrapped at 72 columns that says why:
  1. `ci: run the labeler on pull_request`
  2. `ci: delete a recording pre-release whose pull request closed during upload`
  Example subject from this repo: `ci: hash the Bun version into turbo tasks and give each job its own turbo cache`.
- NO attribution trailers of any kind (no `Co-Authored-By`, no `Signed-off-by`, no "Generated with" line), and no mention of AI, agents, assistants, plans or plan numbers in any commit or file.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- No changeset: nothing under `packages/logixlysia/src/` changes, and `scripts/check-changeset.ts` only asks for one when it does.
- Do NOT push and do NOT open a pull request; your dispatcher does.

## Steps

### Step 1: Switch the labeler to `pull_request`

In `.github/workflows/labeler.yml`, replace

```yaml
on:
  pull_request_target:
```

with

```yaml
on:
  pull_request:
```

Change nothing else in the file. The `permissions:` block stays: it grants the `pull_request` token `pull-requests: write`, which `actions/labeler` and the conflict step need, also on Dependabot PRs.

**Verify**:

- `python3 -c "import yaml; yaml.safe_load(open('.github/workflows/labeler.yml'))" && echo ok` → `ok`.
- `grep -rn "pull_request_target" .github/` → no output.
- `git diff --stat` → one file, `.github/workflows/labeler.yml`, `1 insertion(+), 1 deletion(-)`.
- If `command -v actionlint` prints a path: `actionlint .github/workflows/labeler.yml` → no output.

Commit 1. Body: say that GitHub now refuses to start `pull_request_target` workflows on this public repository without an Actions policy, so every run since 2026-12-04 ended in `startup_failure`; pull requests come from branches of this repository, so `pull_request` gets a token that can write labels.

### Step 2: Delete the pre-release when the PR closed while it uploaded

In `.github/workflows/terminal-recording.yml`, `publish` job:

1. Add one output under `outputs:`, after `png-url`:

   ```yaml
      kept: ${{ steps.release.outputs.kept }}
   ```

2. At the end of the `📦 Upload assets to recording pre-release` step's `run:` script, after the `} >> "$GITHUB_OUTPUT"` block that writes the three URLs, append:

   ```bash
          # The cleanup workflow runs once, when the PR closes. A PR merged while
          # the assets were uploading closed before this release was published,
          # so the cleanup found nothing; delete it here instead.
          state="$(gh pr view "$PR_NUMBER" --json state --jq .state)"
          if [ "$state" = OPEN ]; then
            echo "kept=true" >> "$GITHUB_OUTPUT"
          else
            echo "PR #${PR_NUMBER} is ${state}; deleting ${tag}"
            gh release delete "$tag" --yes --cleanup-tag
            echo "kept=false" >> "$GITHUB_OUTPUT"
          fi
   ```

   Keep the step's existing indentation (the script lines sit at 10 spaces). `GH_REPO` and `GH_TOKEN` are already set on the job, so `gh pr view` and `gh release delete` need no `--repo`. `set -euo pipefail` is already at the top of the script: if `gh pr view` fails, the step fails, which is the safe outcome (the release stays and the weekly sweep removes it).

3. In the `comment` job, extend its `if:` so a deleted recording is not posted:

   ```yaml
    if: github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && needs.publish.outputs.kept == 'true'
   ```

Why after the upload and not before: a check before `gh release create` sees the PR still open in the #809 case (it merged one second after the release was created). A check after the release is published closes the window: if the PR closes after this check, the cleanup workflow starts after the close and finds a published release.

**Verify**:

- `python3 -c "import yaml; yaml.safe_load(open('.github/workflows/terminal-recording.yml'))" && echo ok` → `ok`.
- `grep -c "kept" .github/workflows/terminal-recording.yml` → `4` (the output, two `echo "kept=...`, the `comment` job's `if`).
- If `command -v actionlint` prints a path: `actionlint .github/workflows/terminal-recording.yml` → no output (actionlint runs shellcheck on `run:` blocks when shellcheck is installed).
- Run the appended branch logic locally with a stand-in `gh`, to prove both branches:

  ```bash
  dir=$(mktemp -d)
  printf '%s\n' '#!/usr/bin/env bash' \
    'if [ "$1 $2" = "pr view" ]; then echo "$FAKE_STATE"; else echo "gh $*" >> "$CALLS"; fi' \
    > "$dir/gh"
  chmod +x "$dir/gh"
  for s in OPEN MERGED CLOSED; do
    out=$(mktemp); calls=$(mktemp)
    PATH="$dir:$PATH" FAKE_STATE=$s CALLS=$calls GITHUB_OUTPUT=$out PR_NUMBER=1 tag=recording-pr-1 bash -euo pipefail -c '
      state="$(gh pr view "$PR_NUMBER" --json state --jq .state)"
      if [ "$state" = OPEN ]; then
        echo "kept=true" >> "$GITHUB_OUTPUT"
      else
        echo "PR #${PR_NUMBER} is ${state}; deleting ${tag}"
        gh release delete "$tag" --yes --cleanup-tag
        echo "kept=false" >> "$GITHUB_OUTPUT"
      fi'
    echo "$s -> $(cat "$out") | $(cat "$calls")"
  done
  ```

  → these five lines, in this order (checked at planning time):

  ```text
  OPEN -> kept=true | 
  PR #1 is MERGED; deleting recording-pr-1
  MERGED -> kept=false | gh release delete recording-pr-1 --yes --cleanup-tag
  PR #1 is CLOSED; deleting recording-pr-1
  CLOSED -> kept=false | gh release delete recording-pr-1 --yes --cleanup-tag
  ```

  The script you paste into the workflow must be the same text as the one between the single quotes here.

Commit 2. Body: name the #809 timeline (release created 07:55:45, PR merged 07:55:46, cleanup saw no release at 07:55:54, upload finished after) and say the check runs after the upload because a check before it would have seen the PR open.

### Step 3: Full checks

Run `bun run check` → exit 0. If `turbo` appended a block to the root `AGENTS.md`, run `git checkout -- AGENTS.md`. Then `git status --short` → prints nothing.

## Test plan

- Workflows cannot run locally. The checks are structural (YAML parse, `actionlint` when present) plus the stand-in `gh` run in Step 2, which exercises the new shell branch for an open, a merged and a closed PR.
- The behaviour shows on the PR that carries this change: see Done criteria. A `pull_request` workflow runs the version of the file on the PR's branch, so the PR's own Checks tab proves the labeler change.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -rn "pull_request_target" .github/` prints nothing
- [ ] `grep -c "kept" .github/workflows/terminal-recording.yml` prints `4`
- [ ] Both edited workflows parse with `yaml.safe_load`
- [ ] The Step 2 stand-in run prints the five expected lines
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only `.github/workflows/labeler.yml` and `.github/workflows/terminal-recording.yml`
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] After the dispatcher opens the PR: `gh run list --workflow labeler.yml --branch improve/p19b-278-ci-labeler-and-recordings --limit 1 --json conclusion -q '.[0].conclusion'` prints `success`, and `gh pr view <PR> --json labels -q '[.labels[].name]'` lists at least one label from `.github/labeler.yml`. (The dispatcher checks this; the executor reports that it is pending.)

## STOP conditions

Stop and report back (do not improvise) if:

- An in-scope workflow differs from the excerpts above (another change landed in it).
- `actionlint` reports an error in a line this plan added.
- The stand-in run in Step 2 prints anything other than the five expected lines.
- On the opened PR, the labeler run still ends in `startup_failure`, or fails with `Resource not accessible by integration`. Do not try `pull_request_target` again, and do not change repository settings; report the run URL.
- The fix appears to need `terminal-recording-cleanup.yml` or a repository setting.

## Maintenance notes

- A PR from a fork gets a read-only token on `pull_request`, so the labeler and the conflict step fail there. Every PR in this repository's recent history comes from a branch of the repository itself. If outside contributions become common, the owner can add an Actions policy that allows `pull_request_target` (see https://gh.io/securely-using-pull_request_target) and switch back, which keeps the write token without running PR code.
- `mschilde/auto-label-merge-conflicts` is pinned to a commit of its `master` branch; it scans every open PR, not only the one that triggered the run, so its behaviour does not depend on the event.
- A reviewer should check that the `kept` check runs after the release is published, and that a failing `gh pr view` fails the step rather than deleting anything.
- The ten stale pre-releases listed in "Why this matters" are left to the weekly sweep (the next sweep after 14 days of age deletes each).
