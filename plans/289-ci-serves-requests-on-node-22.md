# Plan 289: CI serves real requests through the built package on Node 22

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- .github/workflows/validate.yml packages/logixlysia/package.json packages/logixlysia/scripts` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests (ci)
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

The package promises Node: `packages/logixlysia/package.json` declares `"engines": { "node": ">=22" }`, and the FAQ says "Node.js 22+ or Bun" (`apps/docs/content/faq.mdx:43`). Every test runs on Bun. The only Node check, `__tests__/api/node-entries.test.ts`, imports each built entry under whatever `node` the runner has and counts its exports; it never builds an app or handles a request, and CI never selects a Node version. A change that breaks request handling on Node (a Bun-only API, a `node:` module difference, an AsyncLocalStorage behaviour) would ship unseen.

After this plan, a `validate.yml` job sets up Node 22, builds the package, and runs a committed script under `node` that serves three real HTTP requests through Elysia's Node adapter and checks the lines the plugin logged, including a `log.fork()` line and `request.route`.

## Current state

- `.github/workflows/validate.yml` — CI on every push to `main` and every PR. Jobs: `security`, `code-quality` (lint, typecheck, test matrix), `elysia-2`, `demo-smoke`. None sets up Node (`grep -n setup-node .github/workflows/validate.yml` prints nothing).
- `.github/workflows/release.yml:153-159` already pins `actions/setup-node` and says why `package-manager-cache` is off:

  ```yaml
      - name: 🟢 Setup Node
        uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: '24'
          # setup-node v7 turns npm caching on (it finds npm in package.json's
          # devEngines.packageManager) and then fails: there is no npm lockfile.
          package-manager-cache: false
  ```

- The `demo-smoke` job (`validate.yml:152-209`) is the shape to copy: checkout with `persist-credentials: false`, `oven-sh/setup-bun` from `package.json`, the `🌵 Cache Bun` step, `bun install --frozen-lockfile`, `bun run build --filter logixlysia`. Every action is pinned by commit SHA with the version in a trailing comment.
- `@elysiajs/node` `^1.4.5` is already a devDependency of `packages/logixlysia` (`package.json:134`; `bun.lock` resolves `1.4.5`), and `bun install` links `node_modules/logixlysia` to `packages/logixlysia`, so a script in the repo can `import { logixlysia } from 'logixlysia'` and get `dist/` through the package's `exports`.
- `packages/logixlysia/package.json` `"files"` lists only `dist`, `README.md`, `LICENSE`, `CHANGELOG.md`, so a new `packages/logixlysia/scripts/` folder is not published. `packages/logixlysia/tsconfig.json` has no `allowJs`, so an `.mjs` file there is not typechecked; Ultracite (oxlint + oxfmt) does lint and format it.

**What the plugin sends a transport on Node** (observed at planning time with `dist` from `1f3f0d3`, Node 26.15.0, `@elysiajs/node` 1.4.5, Elysia 1.4.32): for `GET /users/1`, a handler `INFO "handled"` line, the fork's `INFO "in fork"` line with `meta.context.parentRequest = { method: 'GET', path: '/users/1' }`, the fork's own success line (`meta.request.url` is `http://logixlysia.local/background`), and the access line `INFO ""` with `status: 200`, `request.url` `http://127.0.0.1:3917/users/1` and `request.route` `/users/:id`. `GET /boom` gives `ERROR "boom"`, status 500. `GET /missing` gives `WARNING "NOT_FOUND"`, status 404. `meta.request` carries `method`, `url` and `route`, not a `path`.

**Two traps found while prototyping**, both handled in the script below:

- `app.listen(0)` on the Node adapter reports port `0` back and `app.server` stays `undefined`, so the script listens on a fixed port (`SMOKE_PORT`, default `3917`) and takes the server object from the `listen` callback.
- `app.stop()` throws `Elysia isn't running` with the Node adapter; `server.stop()` on the object the `listen` callback receives works.

The script below passed under Node 26.15.0 at planning time, and failed (exit 1) when its expected route was changed to a wrong value. Node 22 is not installed on the planning machine; CI is the first run on 22.

Repo conventions that apply here:

- Lint is Ultracite (oxlint + oxfmt). oxlint rejects `new Promise` (`promise/avoid-new`), `await` in a loop, and `await` followed by a member access. Lint rules are never disabled and the lint config is never edited to pass. Comments only for a non-obvious why; never an issue number, plan number or change story in a comment.
- `turbo` may append a block to the root `AGENTS.md` when it runs; never commit that change (`git checkout -- AGENTS.md`).
- A name of another logging library must not appear in code, workflows or commit messages.

## Commands you will need

Run from the repository root.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build | `bun run build --filter logixlysia` | exit 0, `packages/logixlysia/dist/index.js` exists |
| Smoke | `node packages/logixlysia/scripts/node-smoke.mjs` | prints `node smoke passed on v<version>`, exit 0 |
| Parse a workflow | `python3 -c "import yaml; yaml.safe_load(open('.github/workflows/validate.yml'))" && echo ok` | `ok` |
| Workflow linter, if present | `command -v actionlint && actionlint .github/workflows/validate.yml` | no output (skip if `command -v` prints nothing) |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Everything | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/scripts/node-smoke.mjs` (create)
- `.github/workflows/validate.yml` (one new job, `node`)

**Out of scope** (do NOT touch, even though they look related):

- `__tests__/api/node-entries.test.ts`: it checks that every entry loads; keep it.
- The `engines` field, `apps/docs/content/faq.mdx`: the promise stays; this plan tests it.
- A Node version matrix (22 and 24) or a test of 22.0 to 22.11: one leg on the newest 22.x is the floor this plan adds; see Maintenance notes.
- Running the Bun test suite under Node, or a Node test runner.
- Other jobs in `validate.yml`, other workflows, `package.json` scripts, `bun.lock`, lint config, `plans/**`.
- No changeset: nothing under `packages/logixlysia/src/` changes.

## Git workflow

- Branch `improve/p19b-289-node-smoke` from `origin/main` (`git switch -c improve/p19b-289-node-smoke origin/main`). If your dispatcher already created it, stay on it.
- Two commits, Conventional Commits, lower case after the colon, body in plain prose wrapped at 72 columns that says why:
  1. `test: add a smoke script that serves requests on Node` (the script)
  2. `ci: serve requests on Node 22 in validate` (the job)
  Example subjects from this repo: `ci: hash the Bun version into turbo tasks and give each job its own turbo cache`, `test: turn coverage on from the test script so a subset run exits 0`.
- NO attribution trailers of any kind (no `Co-Authored-By`, no "Generated with" line), and no mention of AI, agents, assistants, plans or plan numbers in any commit or file.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request; your dispatcher does.

## Steps

### Step 1: Add the smoke script

Create `packages/logixlysia/scripts/node-smoke.mjs` with exactly this content:

```js
// Serves real HTTP requests through the built package on Node with Elysia's
// Node adapter, so CI proves the `engines.node` promise, not only Bun.
import assert from 'node:assert/strict'
import { node } from '@elysiajs/node'
import { Elysia } from 'elysia'
import { logixlysia } from 'logixlysia'

const port = Number(process.env.SMOKE_PORT ?? 3917)
const records = []

const app = new Elysia({ adapter: node() })
  .use(
    logixlysia({
      config: {
        disableFileLogging: true,
        disableInternalLogger: true,
        showStartupMessage: false,
        transports: [
          {
            log: (level, message, meta) => {
              records.push({ level, message, meta })
            }
          }
        ],
        useAsyncLocalStorage: true
      }
    })
  )
  .get('/users/:id', ({ log }) => {
    log.info('handled')
    log.fork('background', child => {
      child.info('in fork')
    })
    return 'ok'
  })
  .get('/boom', () => {
    throw new Error('boom')
  })

const listening = Promise.withResolvers()
app.listen(port, listening.resolve)
const server = await listening.promise

const get = async path => {
  const response = await fetch(`http://127.0.0.1:${port}${path}`)
  return { body: await response.text(), status: response.status }
}

const lineFor = (level, path, status) =>
  records.find(
    record =>
      record.level === level &&
      record.meta?.status === status &&
      new URL(record.meta.request.url).pathname === path
  )

const forkLine = () =>
  records.find(
    record =>
      record.message === 'in fork' &&
      record.meta?.context?.parentRequest?.path === '/users/1'
  )

// Lines are written after the response, so poll for them.
const settled = predicate => {
  const { promise, resolve } = Promise.withResolvers()
  const deadline = Date.now() + 2000
  const timer = setInterval(() => {
    if (predicate() || Date.now() >= deadline) {
      clearInterval(timer)
      resolve()
    }
  }, 10)
  return promise
}

try {
  assert.deepEqual(await get('/users/1'), { body: 'ok', status: 200 })
  const boom = await get('/boom')
  assert.equal(boom.status, 500)
  const missing = await get('/missing')
  assert.equal(missing.status, 404)

  await settled(
    () =>
      lineFor('INFO', '/users/1', 200) !== undefined &&
      lineFor('ERROR', '/boom', 500) !== undefined &&
      lineFor('WARNING', '/missing', 404) !== undefined &&
      forkLine() !== undefined
  )
  const report = JSON.stringify(records)
  assert.equal(
    lineFor('INFO', '/users/1', 200)?.meta.request.route,
    '/users/:id',
    report
  )
  assert.ok(lineFor('ERROR', '/boom', 500), report)
  assert.ok(lineFor('WARNING', '/missing', 404), report)
  assert.ok(forkLine(), report)
} finally {
  await server.stop()
}

process.stdout.write(`node smoke passed on ${process.version}\n`)
```

**Verify**:

- `bun install --frozen-lockfile && bun run build --filter logixlysia` → exit 0.
- `node packages/logixlysia/scripts/node-smoke.mjs; echo "exit=$?"` → `node smoke passed on v<your node version>` then `exit=0`. (Any local Node 22 or later is fine here; CI pins 22.)
- Prove it can fail: `sed "s#^    '/users/:id',\$#    '/users/:nope',#" packages/logixlysia/scripts/node-smoke.mjs > packages/logixlysia/scripts/smoke-broken.mjs && node packages/logixlysia/scripts/smoke-broken.mjs; echo "exit=$?"; rm packages/logixlysia/scripts/smoke-broken.mjs` → an `AssertionError` and `exit=1`. The `sed` matches only the line that holds nothing but the expected route inside `assert.equal(...)`, not the `.get('/users/:id', ...)` route definition; if `bun run format` changed that line's indentation, adjust the pattern so `diff` between the two files shows exactly one changed line. Then `git status --short` shows only `?? packages/logixlysia/scripts/`.
- `bun run lint` → exit 0. If oxfmt reports formatting, run `bun run format` and recheck.

Commit 1.

### Step 2: Add the `node` job

In `.github/workflows/validate.yml`, add this job after the `elysia-2` job and before `demo-smoke` (two-space indentation under `jobs:`, like its neighbours):

```yaml
  node:
    name: Serve requests on Node 22
    runs-on: ubuntu-latest
    steps:
      - name: 🛫 Checkout Code
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - name: 🍞 Setup Bun
        uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0
        with:
          bun-version-file: package.json
      - name: 🟢 Setup Node
        uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          # The oldest major that engines.node in packages/logixlysia allows.
          node-version: '22'
          # setup-node v7 turns npm caching on (it finds npm in package.json's
          # devEngines.packageManager) and then fails: there is no npm lockfile.
          package-manager-cache: false
      - name: 🌵 Cache Bun
        uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
        with:
          path: |
            ~/.bun/install/cache
          key: ${{ runner.os }}-bun-${{ hashFiles('**/bun.lock') }}
          restore-keys: |
            ${{ runner.os }}-bun-
      - name: 🔽 Install Dependencies
        run: bun install --frozen-lockfile
      - name: 🦊 Build Logixlysia
        run: bun run build --filter logixlysia
      - name: 🧪 Serve requests on Node
        run: node packages/logixlysia/scripts/node-smoke.mjs
```

Copy the `uses:` lines for checkout, setup-bun and cache from the existing `demo-smoke` job of the file you have, not from this plan, in case a Dependabot bump changed a SHA since `1f3f0d3`; copy setup-node from `release.yml` the same way. The job has no Turbo cache step on purpose: it runs one build, and every Turbo cache key in this file is per job (`github.job`), so leaving it out shares nothing by accident.

**Verify**:

- `python3 -c "import yaml; d=yaml.safe_load(open('.github/workflows/validate.yml')); print(list(d['jobs']))"` → `['security', 'code-quality', 'elysia-2', 'node', 'demo-smoke']`.
- `grep -c "setup-node@" .github/workflows/validate.yml` → `1`.
- If `command -v actionlint` prints a path: `actionlint .github/workflows/validate.yml` → no output.

Commit 2. Body: the package and the FAQ promise Node 22, every test runs on Bun, and the only Node check loads entries without serving a request; this job builds the package and serves requests on Node 22 through Elysia's Node adapter.

### Step 3: Full checks

Run `bun run check` → exit 0. If `turbo` appended a block to the root `AGENTS.md`, run `git checkout -- AGENTS.md`. Then `git status --short` → prints nothing.

## Test plan

- The smoke script is the test. It asserts the response of `GET /users/1` (200, `ok`), `GET /boom` (500) and `GET /missing` (404), and that the transport received the access line with `request.route` `/users/:id`, the error line, the 404 warning, and the fork's line linked to its parent request.
- Step 1 proves it fails on a wrong expectation.
- The new job's first run on the PR proves it on Node 22; see Done criteria.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `node packages/logixlysia/scripts/node-smoke.mjs` prints `node smoke passed on v...` and exits 0 after a build
- [ ] The jobs list printed in Step 2 is `['security', 'code-quality', 'elysia-2', 'node', 'demo-smoke']`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only `packages/logixlysia/scripts/node-smoke.mjs` and `.github/workflows/validate.yml`
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] After the dispatcher opens the PR: the `Serve requests on Node 22` check succeeds and its log ends with `node smoke passed on v22.` followed by a minor version. (The dispatcher checks this; the executor reports that it is pending.)

## STOP conditions

Stop and report back (do not improvise) if:

- `validate.yml` has no `demo-smoke` job, or its steps differ from the shape described (the file has drifted).
- The smoke script fails locally after a fresh build. Report the assertion message and the records it printed; do not loosen an assertion to make it pass.
- `bun run lint` reports a rule in the script that `bun run format` does not fix. Report the rule; do not disable it.
- The CI job fails on Node 22 while it passed locally on a newer Node. That is a real finding about the `engines` promise: report the log and do not change the Node version.
- `actionlint` reports an error in the new job.

## Maintenance notes

- The job runs the newest Node 22.x. The FAQ also says console colours need 22.12 or later and lines print uncoloured before that; nothing tests 22.0 to 22.11. If the engines floor ever matters at that level, add a `node-version: '22.0'` leg.
- When `engines.node` moves to a newer floor, change `node-version` here in the same change.
- If the smoke grows (file logging, WebSockets through `wrapWs`), keep it a plain `.mjs` script run by `node`: a Bun test file cannot prove Node behaviour.
- A reviewer should check that the job builds before it runs the script, and that the script imports `logixlysia` by name, so it exercises `dist` through the package's `exports` as a user would.
