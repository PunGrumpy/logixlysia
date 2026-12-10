# Plan 241: The release workflow publishes from its own job, and publishes the version npm does not have yet

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- .github/workflows/release.yml scripts package.json` Plan 240 must already be merged, so the only expected change is its two `version-script` lines plus `scripts/sync-lockfile-versions.ts` and the root `changeset:version` script. On any other difference, compare the "Current state" excerpts against the live file; a mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
- **Depends on**: plans/240-lockfile-refreshed-when-the-version-is-bumped.md (both change `.github/workflows/release.yml`; this plan keeps the `version-script` that 240 sets)
- **Category**: security
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

npm publishing uses trusted publishing (OIDC). Any step of a job that has `id-token: write` can mint a token that publishes `logixlysia`. Today one job does everything with that permission: it installs every workspace's dependencies (about 1,465 packages, among them the docs site, the video package and the benchmarks), runs lint, typecheck and the full suite, builds, and publishes. Code from any of those packages runs while the publish identity is available.

Second, the job decides to publish by reading the head commit message. A publish runs only when the message starts with `Version Packages`. That has lost releases twice over:
- 6.13.0 is in the changelog and was never published, because its release pull request was merged as a merge commit.
- The workflow's concurrency group cancels a pending run when a newer push arrives. 14 of the last 100 release runs were cancelled before any job started (for example run `47663908504`). If the cancelled run was the `Version Packages` merge, the release is skipped without a failure.

After this plan:
- A read-only `verify` job runs the checks.
- A `publish` job installs only the release tooling and the package's build dependencies, and alone holds the write scopes.
- The publish decision comes from state: the version in `packages/logixlysia/package.json` is published when npm does not have it and its git tag does not exist.

## Current state

- `.github/workflows/release.yml`, the whole file at `8d8c7fa`. After plan 240 merges, lines 68 and 75 read `version-script: bun run changeset:version`.

  ```yaml
  # .github/workflows/release.yml:1-108
  name: 🚀 Release

  on:
    push:
      branches:
        - main

  concurrency: ${{ github.workflow }}-${{ github.ref }}

  permissions: {}

  jobs:
    release:
      name: 🏎️ Release
      if: ${{ !contains(github.event.head_commit.message, 'ci skip') && !contains(github.event.head_commit.message, 'skip ci') }}
      runs-on: ubuntu-latest
      permissions:
        contents: write
        id-token: write
        issues: write
        pull-requests: write
      outputs:
        published: ${{ steps.changesets.outputs.published }}
      steps:
        - name: 🛫 Checkout Code
          uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        - name: 🕺🏻 Prepare Repository
          run: git fetch --unshallow --tags
        - name: 🟢 Setup Node
          uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
          with:
            node-version: '24'
            registry-url: 'https://registry.npmjs.org'
            cache-dependency-path: 'package.json'
        - name: 🍞 Setup Bun
          uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0
          with:
            bun-version-file: package.json
        - name: 🌵 Cache Bun
          id: bun-cache
          uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
          with:
            path: |
              ~/.bun/install/cache
            key: ${{ runner.os }}-bun-${{ hashFiles('**/bun.lock') }}
            restore-keys: |
              ${{ runner.os }}-bun-
        - name: 🔽 Install Dependencies
          run: bun install --frozen-lockfile
        - name: 🔍 Lint, typecheck and test
          env:
            CI: true
          run: |
            bun run lint
            bun run typecheck
            bun run test
        - name: 🦊 Build Logixlysia
          run: bun run build --filter logixlysia
        # Two flavours of the same action. On ordinary pushes it only opens or
        # refreshes the "Version Packages" PR. Publishing runs solely on the
        # merge of that PR; letting every push attempt a publish made the job
        # fail with a 409 whenever npm still held the last version as staged.
        - name: 🎟️ Create or update the release PR
          if: ${{ !startsWith(github.event.head_commit.message, 'Version Packages') }}
          uses: changesets/action@ae32849d5ba541f9ae29e40e22a623bc13562f51 # v2.1.2
          with:
            github-token: ${{ secrets.GITHUB_TOKEN }}
            version-script: bun run changeset version
        - name: 🎟️ Publish to NPM
          id: changesets
          if: ${{ startsWith(github.event.head_commit.message, 'Version Packages') }}
          uses: changesets/action@ae32849d5ba541f9ae29e40e22a623bc13562f51 # v2.1.2
          with:
            github-token: ${{ secrets.GITHUB_TOKEN }}
            version-script: bun run changeset version
            publish-script: bun run changeset publish

    deploy-docs:
      name: ▲ Deploy docs
      needs: release
      if: needs.release.outputs.published == 'true'
      runs-on: ubuntu-latest
      # Runs a third-party CLI, so no id-token and no write scopes.
      permissions:
        contents: read
      steps:
        - name: 🛫 Checkout Code
          uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
          with:
            persist-credentials: false
        # The CLI has a node shebang, so bunx runs it on Node.
        - name: 🟢 Setup Node
          uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
          with:
            node-version: '24'
            # setup-node v7 turns npm caching on (it finds npm in package.json's
            # devEngines.packageManager) and then fails: there is no npm lockfile.
            package-manager-cache: false
        - name: 🍞 Setup Bun
          uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0
          with:
            bun-version-file: package.json
        - name: ▲ Deploy to Vercel
          run: bunx vercel@62.2.0 --prod --token="$VERCEL_TOKEN"
          env:
            VERCEL_ORG_ID: ${{ secrets.VERCEL_ORG_ID }}
            VERCEL_PROJECT_ID: ${{ secrets.VERCEL_PROJECT_ID }}
            VERCEL_TOKEN: ${{ secrets.VERCEL_TOKEN }}
  ```

- **Why the message gate exists.** Commit `0508a44` ("ci: gate npm publish to release merges…", 2026-09-19) added it after the 6.9.0 release. Before that commit, every push ran the publish variant of the action. npm keeps a freshly published version as "staged" for a few minutes, so the registry did not list it yet. `changeset publish` saw the version as unpublished, tried again on the next push, and failed with `E409 Cannot publish over previously staged version`. Any state-based check must therefore not rely on the registry alone in that window. The git tag fixes this. Publishing creates the tag `logixlysia@<version>`, and the job pushes it in the same step. On the next push the tag is already on origin even while npm still answers 404, so the check skips.

- **How the pinned `changesets/action` (v2.1.2, `ae32849`) chooses a mode**, read from its `src/index.ts`:
  - With pending changeset files in `.changeset/`, it always runs the version mode: open or refresh the release pull request, never publish.
  - With no pending changesets and a `publish-script`, it publishes.
  - With neither, it does nothing.

  So the action cannot publish a version that is missing from npm while new changesets are pending. That is exactly the state after a cancelled `Version Packages` run. This plan therefore runs `changeset publish` directly, then pushes the tag and creates the GitHub release itself. Today the action does those two things in its publish mode, through the GitHub API.

- **Registry and tag facts on 2026-12-10**:
  - `curl -s -o /dev/null -w '%{http_code}' https://registry.npmjs.org/logixlysia/<v>` returns `200` for `6.16.0` and `7.0.0-next.1`, and `404` for `6.13.0` and `9.9.9`.
  - `git ls-remote --tags origin 'logixlysia@*'` lists `logixlysia@6.14.0`, `6.15.0`, `6.16.0`, `7.0.0-next.0` and `7.0.0-next.1`, and no `logixlysia@6.13.0`.
  - `git ls-remote --exit-code --tags origin refs/tags/logixlysia@9.9.9` exits `2`, meaning no match. Other failures exit `128`.

- **6.13.0.** The new check reads only the version in `packages/logixlysia/package.json` at the pushed commit. It never looks at older versions, so it will never try to publish 6.13.0. That version stays in `CHANGELOG.md` and stays off npm, as today.

- **What the publish job needs installed.** Measured with Bun 1.3.14 in a copy of the manifests and lockfile, without sources:
  - `bun install --frozen-lockfile --ignore-scripts --filter './' --filter './packages/logixlysia'` installs 222 packages (a full install is 1,185) and exits 0.
  - `node_modules/.bin` then holds `changeset`, `turbo`, `bunup` and `tsc`, and `node_modules/@repo/typescript-config` links the workspace the build's `tsconfig` extends.

- **The GitHub release body.** The action uses the version's section of `packages/logixlysia/CHANGELOG.md`. This awk prints that section: 30 lines for `6.16.0`, starting with an empty line and then `### Minor Changes`.

  ```sh
  awk -v v="$VERSION" '$0 == "## " v {found=1; next} /^## / && found {exit} found' packages/logixlysia/CHANGELOG.md
  ```

- Validate does not run on the `Version Packages` pull request: it is opened with `GITHUB_TOKEN`, and its runs show `action_required`. The `verify` job is therefore the only check on the commit that gets published. Keep it running lint, typecheck and the full suite.

Repo conventions that apply here:

- Workflows pin third-party actions by full SHA with the tag in a comment, as above. Reuse exactly the SHAs already in this file; add no new action.
- Every job declares its own `permissions`; the workflow-level block stays `permissions: {}`.
- Root scripts in `scripts/` are TypeScript run with `bun scripts/<name>.ts`. `scripts/check-changeset.ts` is the pattern: `node:` imports, constants at the top, `execFileSync` for git.
- Lint is Ultracite (oxlint and oxfmt) and covers `scripts/`. Never add a suppression comment, and never edit lint config.
- Comments only for a reason a reader could not get from the code. The two places that need one are the tag check (the npm staged window) and the filtered install (the publish identity). Never write an issue number, a plan number or a story of the change.
- `turbo` may append a guidance block to the root `AGENTS.md` when it runs. Never commit it: run `git checkout -- AGENTS.md`.
- No changeset is needed: nothing under `packages/logixlysia/src/` changes.
- You cannot run a publish, and you must not try (`npm publish`, `changeset publish`, `gh release create` are forbidden locally). The proof is structural checks plus a dry run of the decision script against the real registry.

## Commands you will need

Run from the repository root.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Lint (with the changeset check) | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Every check | `bun run check` | exit 0 |
| Parse the workflow | `python3 -c "import yaml; d = yaml.safe_load(open('.github/workflows/release.yml')); print(sorted(d['jobs']))"` | the job names |
| Workflow linter, if present | `command -v actionlint && actionlint .github/workflows/release.yml` | no output, exit 0 (skip if `command -v` prints nothing) |
| Decision dry run | `bun scripts/should-publish.ts` | one line, see step 3 |

## Scope

**In scope** (the only files you should modify):

- `.github/workflows/release.yml`
- `scripts/should-publish.ts` (create)

**Out of scope** (do NOT touch, even though they look related):

- An `environment:` key on any job, and GitHub environment settings. The npm trusted-publisher configuration lives on npmjs.com and belongs to the maintainer. A job environment that does not match it fails the next publish. The steps are in Maintenance notes.
- Repository settings (default workflow permissions), npm settings.
- `deploy-docs` beyond its `needs` and `if` lines.
- `.github/workflows/preview-release.yml`, `docs-redeploy.yml` and every other workflow.
- The `concurrency` line. It keeps two release runs from publishing at once; the state-based check makes a cancelled pending run harmless.
- `scripts/sync-lockfile-versions.ts`, the root `package.json` and `bun.lock` (plan 240).
- `plans/**`, `CHANGELOG.md` files, every `version` field.

## Git workflow

- Create the branch from `origin/main`: `git switch -c improve/p18b-241-release-publishes-from-its-own-job-and-by-version origin/main`. If your dispatcher already created it, stay on it.
- Two commits, one per logical unit (steps 1-2, then steps 3-5). Conventional Commits, subject lower case after the colon; body in plain prose wrapped at 72 columns saying why. Example from this repo: `fix(redact): mask a redactPatterns match that includes a key`.
- No trailers of any kind (no `Co-Authored-By`, no `Signed-off-by`, no `Generated with`), and no mention of AI, agents, assistants, plans or plan numbers.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request; your dispatcher does.

## Steps

### Step 1: Split the job into `verify` and `publish` (publish rule unchanged)

Rewrite the `release` job as two jobs. In this commit the publish rule stays the commit-message gate, so the change is reviewable on its own.

`verify`:
- `name: 🔍 Verify`. Move the `if:` (ci skip) line from today's job here.
- `runs-on: ubuntu-latest`, `permissions:` with `contents: read` only.
- Steps:
  1. Checkout with `persist-credentials: false` and `fetch-depth: 0`. Keep the comment `# The changeset check in \`bun run lint\` diffs against main.` as in `validate.yml:42`. This replaces the `git fetch --unshallow --tags` step.
  2. Setup Node `'24'` with `package-manager-cache: false`, no `registry-url`. The suite runs `node` for one test, so Node stays.
  3. Setup Bun.
  4. The existing `🌵 Cache Bun` step unchanged.
  5. `bun install --frozen-lockfile`.
  6. The existing lint, typecheck and test step unchanged.

`publish`:
- `name: 🏎️ Release`, `needs: verify`, `runs-on: ubuntu-latest`.
- `permissions:` exactly as today's job: `contents: write`, `id-token: write`, `issues: write`, `pull-requests: write`.
- `outputs: published: ${{ steps.changesets.outputs.published }}`.
- Steps:
  1. Checkout with `fetch-depth: 0`. Keep the persisted credentials: the changesets action pushes the release branch.
  2. Setup Node exactly as today (`node-version: '24'`, `registry-url: 'https://registry.npmjs.org'`), but replace `cache-dependency-path: 'package.json'` with `package-manager-cache: false`. The publish job restores no cache at all.
  3. Setup Bun.
  4. A step `🔽 Install release tooling` running `bun install --frozen-lockfile --filter './' --filter './packages/logixlysia'`. Precede it with a one-line comment: this job holds the publish identity, so it installs only the root tooling and the package's own dependencies.
  5. `🦊 Build Logixlysia` with `working-directory: packages/logixlysia` and `run: bun run build`.
  6. The two changesets action steps exactly as they are now: the comment above them, both `if:` message gates, `id: changesets`, and the `version-script` and `publish-script` values.

No `🌵 Cache Bun` step in `publish`.

`deploy-docs`: change `needs: release` to `needs: publish`, and the `if:` to `needs.publish.outputs.published == 'true'`. Nothing else.

**Verify**:
- `python3 -c "import yaml; d = yaml.safe_load(open('.github/workflows/release.yml')); print(sorted(d['jobs']))"` → `['deploy-docs', 'publish', 'verify']`.
- Permissions:

  ```sh
  python3 -c "import yaml; d = yaml.safe_load(open('.github/workflows/release.yml')); print(d['permissions'], {k: v['permissions'] for k, v in d['jobs'].items()})"
  ```

  → `{} {'verify': {'contents': 'read'}, 'publish': {'contents': 'write', 'id-token': 'write', 'issues': 'write', 'pull-requests': 'write'}, 'deploy-docs': {'contents': 'read'}}`.
- `grep -c "id-token" .github/workflows/release.yml` → `1`.
- `grep -c "actions/cache@" .github/workflows/release.yml` → `1` (only in `verify`).
- If `command -v actionlint` prints a path: `actionlint .github/workflows/release.yml` → no output, exit 0.

### Step 2: Prove the filtered install is enough, then commit

The filtered install must not run in your worktree: it would change its `node_modules`. Run it in a copy that holds only the manifests and the lockfile:

```sh
SIM="$(mktemp -d)"
for f in package.json bun.lock bunfig.toml $(git ls-files 'apps/*/package.json' 'packages/*/package.json'); do
  mkdir -p "$SIM/$(dirname "$f")" && cp "$f" "$SIM/$f"
done
(cd "$SIM" && bun install --frozen-lockfile --ignore-scripts --filter './' --filter './packages/logixlysia'; echo "exit=$?")
ls "$SIM/node_modules/.bin" | grep -E '^(changeset|turbo|bunup|tsc)$'
ls -d "$SIM/node_modules/@repo/typescript-config"
rm -rf "$SIM"
```

**Verify**: the install prints about 222 packages and `exit=0`. The `ls` prints `bunup`, `changeset`, `tsc` and `turbo`, then the `@repo/typescript-config` path.

Run `bun run format` and `bun run lint` → exit 0. Commit: `ci(release): run the checks in a read-only job and publish from its own`.

### Step 3: Write the decision script

Create `scripts/should-publish.ts`. Behaviour:

1. The version is `process.env.RELEASE_CHECK_VERSION` when set (for dry runs). Otherwise it is the `version` of `packages/logixlysia/package.json`.
2. The tag is `logixlysia@<version>`.
3. `onNpm`: `fetch('https://registry.npmjs.org/logixlysia/<version>')`. Status 200 means true, 404 means false. Throw on any other status, naming the status.
4. `tagged`: `execFileSync('git', ['ls-remote', '--exit-code', '--tags', 'origin', 'refs/tags/<tag>'], { stdio: 'ignore' })`. Success means true. An error whose `status` is `2` means false. Rethrow any other error.
5. `publish = !(onNpm || tagged)`.
6. Print one line to stdout: `<tag>: on npm <onNpm>, tag on origin <tagged>, publish <publish>`.
7. When `process.env.GITHUB_OUTPUT` is set, append `publish=<publish>` and `version=<version>` lines to that file.
8. Exit non-zero when anything throws. A failed check must fail the job, never default to publishing or to skipping.

A shape that was run against the registry while writing this plan, for reference (adapt it to whatever the lint asks):

```ts
const isOnNpm = async (version: string): Promise<boolean> => {
  const response = await fetch(`${REGISTRY}/${PACKAGE_NAME}/${version}`)
  if (response.status === 200) {
    return true
  }
  if (response.status === 404) {
    return false
  }
  throw new Error(`npm registry answered ${response.status} for ${PACKAGE_NAME}@${version}`)
}
```

Put a short comment on the tag check saying why it exists. npm keeps a just-published version staged and answers 404 for a few minutes, so the registry alone would publish twice and fail with E409; the tag is pushed in the same step as the publish.

**Verify** (real registry, real origin, nothing is published):
- `bun scripts/should-publish.ts; echo "exit=$?"` → `logixlysia@6.16.0: on npm true, tag on origin true, publish false` and `exit=0`. A newer version means plan 240 or a release merged; the line must still say `publish false` for a version that is on npm.
- `RELEASE_CHECK_VERSION=99.0.0 bun scripts/should-publish.ts` → `logixlysia@99.0.0: on npm false, tag on origin false, publish true`.
- `OUT="$(mktemp)"; GITHUB_OUTPUT="$OUT" RELEASE_CHECK_VERSION=99.0.0 bun scripts/should-publish.ts > /dev/null; cat "$OUT"` → two lines, `publish=true` and `version=99.0.0`.
- `bun run lint` → exit 0.

### Step 4: Publish by state

In the `publish` job:

1. Right after `🍞 Setup Bun`, add step `🧭 Decide whether to publish` with `id: decide` and `run: bun scripts/should-publish.ts`. It needs no install.
2. Give `🦊 Build Logixlysia` the condition `if: steps.decide.outputs.publish == 'true'`.
3. Delete both changesets action steps and the comment above them. In their place add, in this order:

```yaml
      - name: 🎟️ Publish to npm
        id: npm
        if: steps.decide.outputs.publish == 'true'
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          VERSION: ${{ steps.decide.outputs.version }}
        run: |
          set -euo pipefail
          bun run changeset publish
          tag="logixlysia@${VERSION}"
          if ! git rev-parse -q --verify "refs/tags/${tag}" > /dev/null; then
            echo "::warning::changeset publish created no tag ${tag}; nothing was published"
            exit 0
          fi
          git push origin "refs/tags/${tag}"
          awk -v v="$VERSION" '$0 == "## " v {found=1; next} /^## / && found {exit} found' \
            packages/logixlysia/CHANGELOG.md > "$RUNNER_TEMP/release-notes.md"
          prerelease=()
          if [[ "$VERSION" == *-* ]]; then
            prerelease=(--prerelease)
          fi
          gh release create "$tag" --verify-tag --title "$tag" \
            --notes-file "$RUNNER_TEMP/release-notes.md" "${prerelease[@]}"
          echo "published=true" >> "$GITHUB_OUTPUT"
      - name: 🎟️ Create or update the release PR
        uses: changesets/action@ae32849d5ba541f9ae29e40e22a623bc13562f51 # v2.1.2
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          version-script: bun run changeset:version
```

4. Change the job's `outputs` to `published: ${{ steps.npm.outputs.published }}`.

The release-PR step now runs on every push. After a publish with no pending changesets it logs that there is nothing to do. With pending changesets it opens or refreshes the `Version Packages` pull request, as today.

**Verify**:
- `grep -c "head_commit.message, 'Version Packages'" .github/workflows/release.yml` → `0`.
- `grep -c "startsWith(github.event.head_commit.message" .github/workflows/release.yml` → `0`. The ci-skip line uses `contains`, not `startsWith`.
- `grep -n "steps.decide.outputs.publish == 'true'" .github/workflows/release.yml` → two lines (Build, Publish).
- `grep -n "publish-script" .github/workflows/release.yml` → no output.
- `grep -n "version-script: bun run changeset:version" .github/workflows/release.yml` → one line.
- `python3 -c "import yaml; d = yaml.safe_load(open('.github/workflows/release.yml')); j = d['jobs']; print(j['publish']['outputs'], j['deploy-docs']['needs'], j['deploy-docs']['if'])"` → `{'published': '${{ steps.npm.outputs.published }}'} publish needs.publish.outputs.published == 'true'`.
- The notes command for a real version: `VERSION=6.16.0; awk -v v="$VERSION" '$0 == "## " v {found=1; next} /^## / && found {exit} found' packages/logixlysia/CHANGELOG.md | wc -l` → `30`.
- If `command -v actionlint` prints a path: `actionlint .github/workflows/release.yml` → no output.
- Extract the publish step's script and parse it without running it:

  ```sh
  python3 -c "import yaml; s = [x for x in yaml.safe_load(open('.github/workflows/release.yml'))['jobs']['publish']['steps'] if x.get('id') == 'npm'][0]['run']; open('/tmp/publish-step.sh', 'w').write(s)" && bash -n /tmp/publish-step.sh && echo syntax-ok
  ```

  → `syntax-ok`.

### Step 5: Final checks and commit

Run `bun run format`, then `bun run check` → exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it.

Commit `scripts/should-publish.ts` and the workflow: `ci(release): publish the version npm and origin do not have yet`. In the body, explain the cancelled-pending-run case, and why the tag check closes the E409 window that the message gate was added for.

**Verify**: `git status --short` → prints nothing. `git log --oneline 8d8c7fa..HEAD` → your two commits (plus plan 240's if your base includes it).

## Test plan

There is no test harness for workflows here, and a publish cannot be run. The checks are:

- the YAML structure and permission checks in steps 1 and 4;
- `actionlint` when available;
- `bash -n` on the publish script;
- the filtered-install proof in step 2;
- the decision dry runs against the live registry and origin in step 3.

The first real run is described in Maintenance notes. The reviewer should watch it.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `python3 -c "import yaml; print(sorted(yaml.safe_load(open('.github/workflows/release.yml'))['jobs']))"` prints `['deploy-docs', 'publish', 'verify']`
- [ ] `grep -c "id-token: write" .github/workflows/release.yml` prints `1`, and it sits in the `publish` job (step 1's permissions command)
- [ ] `grep -c "startsWith(github.event.head_commit.message" .github/workflows/release.yml` prints `0`
- [ ] `grep -c "environment:" .github/workflows/release.yml` prints `0`
- [ ] `bun scripts/should-publish.ts` prints `... on npm true, tag on origin true, publish false` for the current version, and `RELEASE_CHECK_VERSION=99.0.0 bun scripts/should-publish.ts` prints `... publish true`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only <base>..HEAD` lists only `.github/workflows/release.yml` and `scripts/should-publish.ts`
- [ ] `git log --format=%B <base>..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The `version-script` lines do not read `bun run changeset:version` (plan 240 is not on your base).
- The filtered install in step 2 fails, or `changeset`, `turbo` or `bunup` is missing after it.
- A decision dry run prints anything other than the expected line, or the registry answers a status other than 200 or 404.
- `git ls-remote origin` fails from your shell. Report it; do not change the script to swallow the error.
- `actionlint` reports an error you cannot fix without changing the job layout this plan prescribes.
- The design seems to need an `environment:` key, a new action, or a secret other than `GITHUB_TOKEN`.
- `bun run lint` fails on the script and the only fix is a suppression comment or a lint config change.

## Maintenance notes

**What the first runs on `main` should show** (the reviewer watches them in the Actions tab):

1. The merge of this change itself. `verify` passes. In `publish`, the decide step prints `logixlysia@6.16.0: on npm true, tag on origin true, publish false`. `🦊 Build Logixlysia` and `🎟️ Publish to npm` are skipped. `🎟️ Create or update the release PR` refreshes the open `Version Packages` pull request (#763), and with plan 240 merged its diff includes the `bun.lock` version line. `▲ Deploy docs` is skipped.
2. The merge of the `Version Packages` pull request. The decide step prints `logixlysia@6.17.0: on npm false, tag on origin false, publish true`, or whatever version that pull request sets. Then:
   - `npm view logixlysia@6.17.0 version` returns the version;
   - `git ls-remote --tags origin refs/tags/logixlysia@6.17.0` lists the tag;
   - `gh release view logixlysia@6.17.0` exists with the changelog section;
   - the provenance at `https://registry.npmjs.org/-/npm/v1/attestations/logixlysia@6.17.0` names `.github/workflows/release.yml` on `refs/heads/main`;
   - `▲ Deploy docs` runs.
3. The next push after that: `on npm true` (or `on npm false` during the staged window), `tag on origin true`, `publish false`, no E409.

If the first publish fails at the OIDC exchange, compare the job's permissions with the trusted-publisher settings on npmjs.com before changing anything else.

**Maintainer steps, not done by this plan:**

- Bind publishing to a protected environment:
  1. Create a GitHub environment (for example `npm-publish`) with a deployment branch policy of `main`, plus `next` if pre-releases are published from that branch again. Version `7.0.0-next.1` was published by `release.yml` on `refs/heads/next`.
  2. Enter the same name in the "Environment name" field of the trusted publisher on npmjs.com.
  3. Add `environment: npm-publish` to the `publish` job in the same change.

  Until all three match, publishing fails. That is the reason this plan leaves them out. Today npm accepts a token from `release.yml` on any branch, so anyone who can push a branch with an edited `release.yml` can publish.
- Set the repository's default workflow permissions to read (Settings → Actions → General). The API reports `"default_workflow_permissions":"write"`. Every workflow here declares its own permissions, so this only guards future workflows.
- Consider npm's "Require two-factor authentication and disallow tokens" for the package, now that publishing needs no token.

**Other notes:**

- If npm accepted a publish but the tag push failed, the next run may try again during the staged window and fail with E409. After the window it skips, but the tag stays missing. Create it by hand: `git tag logixlysia@<version> <sha> && git push origin logixlysia@<version>`.
- 6.13.0 stays unpublished; the check reads only the version at the pushed commit.
- A new step in `publish` runs with the publish identity. Keep that job's installs and scripts to what publishing needs.
