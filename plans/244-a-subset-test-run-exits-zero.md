# Plan 244: Running a subset of the tests exits 0 when nothing fails, and the coverage gate still applies to the full suite

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- packages/logixlysia/bunfig.toml packages/logixlysia/package.json .github/workflows/validate.yml .github/CONTRIBUTING.md` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live files before proceeding; on a mismatch, treat it as a STOP condition. Plan 242 changes the cache steps of `validate.yml`; that is expected and does not touch line 132.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

`packages/logixlysia/bunfig.toml` turns coverage on for every `bun test` and sets a coverage threshold. A run of one file or one folder covers only part of `src/`, falls under the threshold, and exits 1 even when every test passed. Bun has no command-line switch to turn bunfig's coverage off (`--coverage=false` is rejected). So contributors, editors and agents cannot tell a passing subset from a failing one by the exit code. Earlier plans in this repository had to tell their executors to ignore it.

After this plan, plain `bun test` exits 0 when no test fails. The package's `test` script, which CI and `bun run check` use through Turborepo, turns coverage on with `--coverage`, so the threshold still guards the full suite.

## Current state

- `packages/logixlysia/bunfig.toml`, the whole file:

  ```toml
  # packages/logixlysia/bunfig.toml:1-9
  [test]
  coverage = true
  preload = ["./__tests__/_helpers/clean-env.ts"]
  # Build config that the API-surface test imports, not library code. The
  # test helpers branch on the installed Elysia line, so part of them never
  # runs in a given suite.
  coveragePathIgnorePatterns = ["bunup.config.ts", "__tests__/_helpers/**"]
  coverageSkipTestFiles = true
  coverageThreshold = { lines = 0.80, functions = 0.70 }
  ```

- `packages/logixlysia/package.json:120-127`, the scripts:

  ```json
    "scripts": {
      "build": "bunup",
      "clean": "git clean -fdx .turbo dist node_modules coverage",
      "dev": "bunup --watch",
      "test": "bun test",
      "test:coverage": "bun test --coverage --coverage-reporter=lcov",
      "typecheck": "tsc --noEmit --emitDeclarationOnly false"
    },
  ```

- How CI runs the suite:
  - Root `package.json:22-23`: `"test": "turbo test"` and `"test:coverage": "turbo test:coverage"`. Turborepo runs each package's script of the same name.
  - `.github/workflows/validate.yml:35-36` (matrix entry `Test`) runs `bun run test`, and `release.yml` runs `bun run test` before publishing.
  - `.github/workflows/validate.yml:127-132`, the Elysia 2 jobs, call Bun directly:

    ```yaml
          - name: 🔍 Run Test
            if: steps.elysia.outputs.skip != 'true'
            working-directory: packages/logixlysia
            env:
              CI: true
            run: bun test
    ```

    After this plan, plain `bun test` no longer measures coverage. Change that line to `bun run test` so those jobs keep the gate they have today.

- What was measured while writing this plan, on Bun 1.4.5, in `packages/logixlysia`:
  - With the current bunfig, `bun test __tests__/errors/` gives 62 pass, 0 fail, `All files | 49.78 | 54.27` and exit 1.
  - `bun test --coverage=false __tests__/errors/` prints the help text and exits 1: there is no such switch.
  - With a copy of the bunfig that lacks only the `coverage = true` line (passed through `bun --config=<copy> test`):
    - `bun test __tests__/errors/` exits 0;
    - `bun test --coverage __tests__/errors/` prints the coverage table and exits 1. The threshold applies whenever coverage is on, with no need for `coverage = true`.

- `.github/CONTRIBUTING.md:61` and `:109` tell contributors to run `bun test` in the package. Line 109 reads `- \`bun test\` - Run tests for that package only (build first)`.

Repo conventions that apply here:

- Comments only for a reason a reader could not get from the code. Keep the existing comment in `bunfig.toml`, which explains the ignore patterns. Never write an issue number, a plan number or a story of the change.
- Lint config is never edited and rules are never disabled.
- `turbo` may append a guidance block to the root `AGENTS.md` when it runs. Never commit it: run `git checkout -- AGENTS.md`.
- No changeset is needed: nothing under `packages/logixlysia/src/` changes. The edit to `packages/logixlysia/package.json` touches a script, which is not shipped behaviour.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` (repository root) | exit 0 |
| Build | `cd packages/logixlysia && bun run build` | exit 0 |
| Every check | `bun run check` (repository root) | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/bunfig.toml`: delete line 2 only
- `packages/logixlysia/package.json`: the `test` script only
- `.github/workflows/validate.yml`: line 132 only
- `.github/CONTRIBUTING.md`: line 109 only

**Out of scope** (do NOT touch, even though they look related):

- `coverageThreshold` values and the ignore patterns.
- The `test:coverage` script: it already passes `--coverage`.
- `turbo.json`, the root `package.json`, every other workflow, and the cache steps of `validate.yml` (plan 242).
- `plans/**`.

## Git workflow

- Create the branch from `origin/main`: `git switch -c improve/p18b-244-a-subset-test-run-exits-zero origin/main`. If your dispatcher already created it, stay on it.
- One commit: `test: turn coverage on from the test script so a subset run exits 0`. Conventional Commits, lower case after the colon; body in plain prose wrapped at 72 columns saying why. Example from this repo: `fix(redact): mask a redactPatterns match that includes a key`.
- No trailers of any kind (no `Co-Authored-By`, no `Signed-off-by`, no `Generated with`), and no mention of AI, agents, assistants, plans or plan numbers.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request; your dispatcher does.

## Steps

### Step 1: Record the current behaviour

`bun install --frozen-lockfile` at the root, then:

```sh
cd packages/logixlysia && bun run build
bun test __tests__/errors/ > /dev/null 2>&1; echo "exit=$?"
```

**Verify**: `exit=1`, the behaviour this plan removes.

### Step 2: Move coverage from bunfig to the script

1. In `packages/logixlysia/bunfig.toml`, delete line 2 (`coverage = true`). Keep every other line.
2. In `packages/logixlysia/package.json`, set `"test": "bun test --coverage"`.
3. In `.github/workflows/validate.yml:132`, change `run: bun test` to `run: bun run test`.
4. In `.github/CONTRIBUTING.md:109`, replace the line with `- \`bun test\` - Run tests for that package only, or one file or folder of them (build first). \`bun run test\` runs them with the coverage gate CI applies`.

**Verify**:
- `grep -c "coverage = true" packages/logixlysia/bunfig.toml` → `0`.
- `grep -n '"test": "bun test --coverage"' packages/logixlysia/package.json` → one line.
- `sed -n 132p .github/workflows/validate.yml` → `        run: bun run test`.
- `python3 -c "import yaml; yaml.safe_load(open('.github/workflows/validate.yml'))" && echo ok` → `ok`.

### Step 3: Check each way the suite is run

All commands from `packages/logixlysia` unless shown otherwise.

| # | Command | Expected |
| --- | --- | --- |
| a | `bun test __tests__/errors/ > /dev/null 2>&1; echo "exit=$?"` | `exit=0` (subset, no coverage) |
| b | `bun test __tests__/errors/ 2>&1 \| grep -c "All files"` | `0` (no coverage table) |
| c | `bun run test __tests__/errors/ > /dev/null 2>&1; echo "exit=$?"` | `exit=1` (the package script applies the threshold to a subset) |
| d | `bun run test:coverage __tests__/errors/ > /dev/null 2>&1; echo "exit=$?"` | `exit=1` (the threshold applies with the lcov reporter) |
| e | from the root: `bun run test > /tmp/full-test.log 2>&1; echo "exit=$?"; grep -c "All files" /tmp/full-test.log` | `exit=0`, then a count of at least `1` (the full suite through Turborepo, with coverage on and above the threshold) |
| f | from the root: `bun run test:coverage > /dev/null 2>&1; echo "exit=$?"; test -s packages/logixlysia/coverage/lcov.info && echo lcov-ok` | `exit=0`, then `lcov-ok` |

Rows c and d prove the gate still applies on the paths CI uses. Row e is the path `bun run check` and the `Test` job use.

If `turbo` replays a cached result for rows e and f (`cache hit, replaying logs`), run them again with `--force` passed to Turborepo: `bunx turbo test --force` and `bunx turbo test:coverage --force`. The expected results are the same.

### Step 4: Full checks and commit

From the repository root: `bun run check` → exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it. `rm -rf packages/logixlysia/coverage` if row f left it and `git status` shows it (it should be ignored).

Commit the four files: `test: turn coverage on from the test script so a subset run exits 0`.

**Verify**: `git status --short` → prints nothing.

## Test plan

No new test. Step 3's table is the check: rows a and b show the subset is fixed; rows c to f show the gate still applies to the package script, the coverage script and the Turborepo runs CI uses.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `cd packages/logixlysia && bun test __tests__/errors/` exits 0
- [ ] `cd packages/logixlysia && bun run test __tests__/errors/` exits 1, and `bun run test:coverage __tests__/errors/` exits 1
- [ ] `bun run test` from the root exits 0 and its output contains `All files`
- [ ] `bun run test:coverage` from the root exits 0 and writes a non-empty `packages/logixlysia/coverage/lcov.info`
- [ ] `sed -n 132p .github/workflows/validate.yml` prints `        run: bun run test`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only <base>..HEAD` lists only the four in-scope files
- [ ] `git log --format=%B <base>..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- Row a still exits 1. Report the output: another bunfig setting turns coverage on.
- Row c or d exits 0. The threshold does not apply with `--coverage`. Restore `coverage = true` and report; do not lower the threshold.
- Row e exits 1 because the full suite is under the threshold. That would be a coverage drop unrelated to this plan. Report the `All files` line.
- `bun run check` fails in a step that passed on the base commit.

## Maintenance notes

- The coverage gate now lives in two scripts, `test` and `test:coverage`. A new way of running the suite in CI must go through one of them (`bun run test`), not through `bun test`, or it runs without the gate.
- Editor test runners and `bun test <file>` now report pass or fail through the exit code, with no coverage table.
- If Bun adds a command-line switch that turns bunfig coverage off, nothing here needs to change.
