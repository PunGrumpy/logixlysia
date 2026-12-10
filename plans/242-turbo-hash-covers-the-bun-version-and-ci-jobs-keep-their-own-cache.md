# Plan 242: Turbo's task hash covers the Bun version, and each CI job keeps its own Turbo cache

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- turbo.json .github/workflows/validate.yml .github/workflows/terminal-recording.yml .github/workflows/preview-release.yml` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live files before proceeding; on a mismatch, treat it as a STOP condition. Plan 244 changes one line of `validate.yml` (line 132, `run: bun test`). That change is expected and does not conflict.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

CI restores Turbo's local cache (`.turbo`) between runs, and Turbo replays a task's cached output when the task's hash is unchanged. The hash ignores the Bun version and the root `bunfig.toml`. So a pull request that only upgrades Bun (the `packageManager` and `devEngines` fields of the root `package.json`) has the same `logixlysia#build` and `logixlysia#test` hashes as `main`. It can replay the old build, and the old test results, instead of running them on the new Bun.

Separately, six CI jobs save `.turbo` under one shared key. Whichever job finishes first wins, and the others log `Unable to reserve cache`. Whether a later run replays a build or a test then depends on that race.

After this plan the Bun version and `bunfig.toml` are part of every task hash. Each job also restores and saves its own `.turbo`, and all jobs share one package cache keyed by the lockfile.

## Current state

- `turbo.json:4-5`:

  ```json
    "envMode": "loose",
    "globalDependencies": ["**/.env.*local"],
  ```

- Root `package.json:34-50` pins Bun twice: `devEngines.packageManager[0].version` is `"1.3.14"` (line 38) and `"packageManager": "bun@1.3.14"` (line 50). `setup-bun` reads the version from there (`bun-version-file: package.json`).

- What was measured while writing this plan. A `git archive` copy of `8d8c7fa` was given its own git repository (`git init`, one commit). Then `turbo run test build --filter logixlysia --dry=json` was run:

  | Change | `logixlysia#build` | `logixlysia#test` |
  | --- | --- | --- |
  | none (base) | `f5bf250891c09bcb` | `442b454e03100b39` |
  | Bun 1.3.14 → 1.4.5 in both fields | `f5bf250891c09bcb` (same) | `442b454e03100b39` (same) |
  | with `"package.json", "bunfig.toml"` added to `globalDependencies` | `f37e375e52aafa3b` | `9197bdcbbeb343a8` |
  | ...and then the Bun bump | `af3644ee37f3e3c3` (changed) | `6cdb17a5c397352c` (changed) |
  | ...or instead a root `bunfig.toml` edit | `635992e1e338fda5` (changed) | `a8091d0664eb55dc` (changed) |

  The hash values in your worktree will differ, because Turbo hashes git state. Only "same" versus "changed" matters.

- One cache step holds both the package cache and `.turbo`, under a key shared by every job that has it. In `validate.yml` it appears three times: `code-quality` (lines 48-58, with `id: bun-cache`), `elysia-2` (94-103) and `demo-smoke` (148-157). It also appears once each in `terminal-recording.yml` (`record` job, lines 37-46) and `preview-release.yml` (`publish` job, lines 140-149):

  ```yaml
  # .github/workflows/validate.yml:48-58
        - name: 🌵 Cache Bun
          id: bun-cache
          uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
          with:
            path: |
              ~/.bun/install/cache
              .turbo
            key: ${{ runner.os }}-bun-${{ hashFiles('**/bun.lock') }}-${{ github.sha }}
            restore-keys: |
              ${{ runner.os }}-bun-${{ hashFiles('**/bun.lock') }}-
              ${{ runner.os }}-bun-
  ```

  The other four copies are identical except that they have no `id:`. Nothing reads `steps.bun-cache`: `grep -rn "steps.bun-cache" .github` prints nothing. `release.yml:39-47` (out of scope) has `id: bun-cache` too, unused.

- Evidence from CI, from the `main` push run `47708698303` of Validate:
  - `Lint & Format`, `Test`, `Test on Elysia rc` and `Test on Elysia next` each log `Failed to save: Unable to reserve cache with key Linux-bun-…-8ef9232…`.
  - `Playground smoke` logs `cache hit, replaying logs ae21d2eb91421155`, which is the `logixlysia#build` hash.
  - `Typecheck` logs `cache hit, replaying logs 91f954ba1039946d`.

- `release.yml:39-47` and `bench.yml` already cache only `~/.bun/install/cache`, with key `${{ runner.os }}-bun-${{ hashFiles('**/bun.lock') }}` and restore key `${{ runner.os }}-bun-`, in the block form `path: |` followed by `~/.bun/install/cache`. Use exactly that form for the package cache, so all workflows share one entry per lockfile. The cache version depends on the path text.

Repo conventions that apply here:

- Actions are pinned by full SHA with the tag in a comment. Reuse `actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0`; add no new action.
- Step names carry an emoji, like the rest of these files.
- Comments only for a reason a reader could not get from the code. Never write an issue number, a plan number or a story of the change.
- `turbo` may append a guidance block to the root `AGENTS.md` when it runs, including `--dry`. Never commit it: run `git checkout -- AGENTS.md`.
- No changeset is needed: nothing under `packages/logixlysia/src/` changes.

## Commands you will need

Run from the repository root.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Task hashes | the `hashes` function in step 1 | `build=<hash> test=<hash>` |
| Parse a workflow | `python3 -c "import yaml; yaml.safe_load(open('<file>'))" && echo ok` | `ok` |
| Workflow linter, if present | `command -v actionlint && actionlint <files>` | no output (skip if `command -v` prints nothing) |
| Every check | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `turbo.json`: only `globalDependencies`
- `.github/workflows/validate.yml`: only the three `🌵 Cache Bun` steps
- `.github/workflows/terminal-recording.yml`: only its `🌵 Cache Bun` step
- `.github/workflows/preview-release.yml`: only its `🌵 Cache Bun` step

**Out of scope** (do NOT touch, even though they look related):

- `.github/workflows/release.yml`: plans 240 and 241 rewrite it, and its cache already has the target form.
- `.github/workflows/bench.yml`: already has the target form for packages and caches no `.turbo`.
- `validate.yml:132` (`run: bun test`): plan 244 changes it.
- `packageManager` and `devEngines` values: only edit them temporarily in step 1, and revert.
- Turbo task definitions (`tasks` in `turbo.json`), `envMode`.
- `plans/**`.

## Git workflow

- Create the branch from `origin/main`: `git switch -c improve/p18b-242-turbo-hash-covers-the-bun-version-and-ci-jobs-keep-their-own-cache origin/main`. If your dispatcher already created it, stay on it.
- Two commits: `build(turbo): hash the root package.json and bunfig.toml into every task`, then `ci: give each job its own turbo cache and share one package cache`. Conventional Commits, lower case after the colon; body in plain prose wrapped at 72 columns saying why. Example from this repo: `fix(redact): mask a redactPatterns match that includes a key`.
- No trailers of any kind (no `Co-Authored-By`, no `Signed-off-by`, no `Generated with`), and no mention of AI, agents, assistants, plans or plan numbers.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request; your dispatcher does.

## Steps

### Step 1: Show the hash ignores the Bun version (before)

Define this shell function (bash) in the repository root:

```sh
hashes() {
  ./node_modules/.bin/turbo run test build --filter logixlysia --dry=json 2>/dev/null \
    | python3 -c "import json, sys; d = json.load(sys.stdin); print(' '.join(t['taskId'].split('#')[1] + '=' + t['hash'] for t in d['tasks'] if t['taskId'].startswith('logixlysia#')))"
}
```

Run:

```sh
hashes                       # A
sed -i.bak 's/"bun@1.3.14"/"bun@9.9.9"/; s/"version": "1.3.14"/"version": "9.9.9"/' package.json
hashes                       # B
mv package.json.bak package.json
git checkout -- AGENTS.md 2>/dev/null; git status --short
```

**Verify**: line B equals line A (the bug). `git status --short` prints nothing.

### Step 2: Hash the root `package.json` and `bunfig.toml`

Change `turbo.json:5` to:

```json
  "globalDependencies": ["**/.env.*local", "package.json", "bunfig.toml"],
```

Commit: `build(turbo): hash the root package.json and bunfig.toml into every task`.

**Verify** (after the commit, so the tree is clean):

```sh
hashes                       # C
sed -i.bak 's/"bun@1.3.14"/"bun@9.9.9"/; s/"version": "1.3.14"/"version": "9.9.9"/' package.json
hashes                       # D
mv package.json.bak package.json
printf '\n# probe\n' >> bunfig.toml
hashes                       # E
git checkout -- bunfig.toml AGENTS.md 2>/dev/null; git status --short
```

Both `build=` and `test=` differ between C and D, and between C and E. `git status --short` prints nothing.

### Step 3: Split the cache steps

Replace each of the five `🌵 Cache Bun` steps with these two steps. Keep `id: bun-cache` on the first one in `validate.yml`'s `code-quality` job only, where it is today. Keep each file's indentation.

```yaml
      - name: 🌵 Cache Bun
        uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
        with:
          path: |
            ~/.bun/install/cache
          key: ${{ runner.os }}-bun-${{ hashFiles('**/bun.lock') }}
          restore-keys: |
            ${{ runner.os }}-bun-
      - name: 🌵 Cache Turbo
        uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
        with:
          path: .turbo
          # One entry per job: jobs run different tasks, and a shared key is
          # saved by whichever job finishes first.
          key: ${{ runner.os }}-turbo-${{ github.job }}-${{ strategy.job-index }}-${{ github.sha }}
          restore-keys: |
            ${{ runner.os }}-turbo-${{ github.job }}-${{ strategy.job-index }}-
```

Put the comment only on the first `🌵 Cache Turbo` step of each file. `strategy.job-index` is 0 for a job without a matrix and tells the matrix entries apart (`Lint & Format`, `Typecheck` and `Test`; `next` and `rc`). The job ids (`code-quality`, `elysia-2`, `demo-smoke`, `record`, `publish`) do not repeat across these three files.

Commit: `ci: give each job its own turbo cache and share one package cache`.

**Verify**:
- `for f in validate terminal-recording preview-release; do python3 -c "import yaml; yaml.safe_load(open('.github/workflows/$f.yml'))" && echo "$f ok"; done` → three `ok` lines.
- `grep -c 'turbo-${{ github.job }}-${{ strategy.job-index }}-${{ github.sha }}' .github/workflows/validate.yml .github/workflows/terminal-recording.yml .github/workflows/preview-release.yml` → `3`, `1`, `1`.
- `grep -rn "bun.lock') }}-\${{ github.sha }}" .github/workflows` → no output.
- `grep -rn -B3 "^ *\.turbo$" .github/workflows` → no output: `.turbo` no longer appears inside a multi-line `path:` block.
- `grep -c "id: bun-cache" .github/workflows/validate.yml` → `1`.
- If `command -v actionlint` prints a path: `actionlint .github/workflows/validate.yml .github/workflows/terminal-recording.yml .github/workflows/preview-release.yml` → no output.

### Last step: full checks

Run `bun run check` → exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short` → prints nothing.

## Test plan

- Step 1 shows the hash ignoring the Bun version; step 2 shows it following the Bun version and `bunfig.toml`.
- The workflow checks are structural (YAML parse, key counts, `actionlint` when present). The behaviour shows in the first CI runs; see Maintenance notes.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n globalDependencies turbo.json` prints `5:  "globalDependencies": ["**/.env.*local", "package.json", "bunfig.toml"],`
- [ ] The step 2 probe: `build=` and `test=` hashes differ before and after a temporary Bun version edit, and before and after a temporary root `bunfig.toml` edit
- [ ] The step 3 `grep -c` prints `3`, `1`, `1`, and no workflow key ends in `bun.lock') }}-${{ github.sha }}`
- [ ] All three edited workflows parse with `yaml.safe_load`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only <base>..HEAD` lists only `turbo.json`, `.github/workflows/validate.yml`, `.github/workflows/terminal-recording.yml` and `.github/workflows/preview-release.yml`
- [ ] `git log --format=%B <base>..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- Line B differs from line A in step 1. The hash already covers the Bun version; report it and do not change `turbo.json`.
- The step 2 probe shows no change in one of the two hashes.
- `turbo` rejects `package.json` or `bunfig.toml` in `globalDependencies`, or warns about them.
- `actionlint` rejects `strategy.job-index` or `github.job` in a cache key.
- A cache step in an in-scope file differs from the excerpt (another change landed in it).

## Maintenance notes

- What the first Validate runs after the merge should show:
  - A pull request run restores `Linux-bun-<lock hash>` for packages and its own `Linux-turbo-<job>-<index>-…` for Turbo.
  - No `🌵 Cache Turbo` post step logs `Unable to reserve cache`.
  - The `🌵 Cache Bun` post step may log it in all but one job. That is expected: every job shares that key, and its content is the same.
- With its own cache, the `Test` job replays the suite (`cache hit, replaying logs`) on a pull request whose `logixlysia#test` hash matches `main`'s, for example a docs-only change. That is correct only while the hash covers every input of the suite. It does not cover the runner's Node version (one test spawns `node`) or environment variables (`envMode: loose`). If a replayed suite ever hides a failure, drop the `🌵 Cache Turbo` step from the `Test` matrix entry rather than widen the hash.
- A new workflow job that caches `.turbo` should use the same per-job key.
- Adding the root `package.json` to the hash means any change to a root script or root dev dependency rebuilds and retests everything once. That is the cost of covering the Bun version.
