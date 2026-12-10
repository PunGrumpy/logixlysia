# Plan 251: The ClickHouse transport can use asynchronous inserts

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- packages/logixlysia/src/clickhouse.ts packages/logixlysia/__tests__/adapters/clickhouse.test.ts apps/docs/content/adapters/clickhouse.mdx skills/logixlysia/SKILL.md 'apps/docs/content/migration-from-*.mdx'` If `src/clickhouse.ts` or its test changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition. A change to the docs files elsewhere than the lines quoted here is fine.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW (opt-in; the default insert URL does not change)
- **Depends on**: none. Plans 248, 249 and 250 of this pass also edit `skills/logixlysia/SKILL.md` and the migration page, in other sections; a textual conflict there is resolved by keeping both sides.
- **Category**: direction
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

The ClickHouse transport sends each batch as one `INSERT … FORMAT JSONEachRow` over HTTP, and each insert creates a new data part on the server. With many app instances each flushing small batches every two seconds, parts pile up faster than ClickHouse merges them and inserts start failing with "too many parts". ClickHouse's own fix is asynchronous inserts: the server buffers small inserts and writes them as one part. After this plan, `createClickHouseTransport({ asyncInsert: true })` turns that on. By default it still waits until the server has written the data, so a failed insert keeps reaching `onError` and `onDropped`; `waitForAsyncInsert: false` trades that for a faster answer.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia`.

- `src/clickhouse.ts` (128 lines). Options at lines 20-51 (`database`, `password`, `table`, `url`, `username`, plus `BatchTransportOptions`). The insert URL is built at lines 104-124:

  ```ts
  // src/clickhouse.ts:104-107
  const query = new URLSearchParams({
    date_time_input_format: 'best_effort',
    query: `INSERT INTO ${database}.${table} FORMAT JSONEachRow`
  })

  // src/clickhouse.ts:119-125
  return createHttpTransport({
    body: entries => entries.map(toRow).join('\n'),
    headers,
    name: 'ClickHouse',
    options,
    url: `${baseUrl}/?${query.toString()}`
  })
  ```

  The default URL, computed at `8d8c7fa` with these exact calls, is `http://localhost:8123/?date_time_input_format=best_effort&query=INSERT+INTO+default.logs+FORMAT+JSONEachRow`, and with the two new parameters appended `…&async_insert=1&wait_for_async_insert=0`.

- Option errors in adapters go through `transportError(adapter, detail)` (`src/adapters/shared.ts:176-180`), which builds `[logixlysia] <adapter> transport: <detail>`; the ClickHouse adapter already uses it for a bad identifier (`src/clickhouse.ts:53-61`). No adapter checks a boolean option yet.
- How adapters treat an option that has no effect without another: silently. The Loki adapter sends no credentials for a `username` without a `password` and does not throw (`src/loki.ts:101-107`, pinned by `a username without a password sends no credentials` in `__tests__/adapters/loki.test.ts:338`); the Axiom adapter lets `edgeUrl` win over `edge` without a word (`src/axiom.ts:47-64`). So `waitForAsyncInsert` without `asyncInsert: true` is **silently ignored** here too: it is still type-checked as a boolean, and it adds nothing to the URL.
- `__tests__/adapters/clickhouse.test.ts` (121 lines): `CLEAR_ENV`, `stubEnv`, `stubFetch`; `inserts JSONEachRow rows with flattened attributes` (line 25) reads `new URL(stub.calls[0]?.url).searchParams`.
- ClickHouse settings, checked on 2026-12-10 against ClickHouse's documentation (clickhouse.com/docs via Context7: "async_insert_* session settings", "wait_for_* session settings", "Asynchronous inserts"), not against a live server:
  - `async_insert` (Bool, default 0): "If true, data from INSERT query is stored in queue and later flushed to table in background."
  - `wait_for_async_insert` (Bool, default 1): "If true wait for processing of asynchronous insertion." With 0 the INSERT "is processed almost instantly", so the client gets its answer when the data is queued. An error during the later flush is then not in the HTTP response, so this library cannot report it (inferred from that description).
  - Settings can be passed on the HTTP interface as URL query parameters, as `date_time_input_format` already is. Boolean settings take `1`/`0`.
- Docs: `apps/docs/content/adapters/clickhouse.mdx` (options table lines 73-79, the batching paragraph at line 106, "## Troubleshooting" at 108); `skills/logixlysia/SKILL.md` "## 7. Destinations" (lines 186-263; the list of subpaths is line 205); the migration page `apps/docs/content/migration-from-*.mdx` (exactly one file matches) drains table, ClickHouse row at line 127. The reference library's ClickHouse drain turns asynchronous inserts on by default and does not wait (`async_insert=1&wait_for_async_insert=0`); this transport keeps both off unless asked, and waits when on.

Repo conventions that apply here:

- Bun 1.3.14 workspaces. Tests use `bun:test`, live in `packages/logixlysia/__tests__/<area>/*.test.ts`, and assert what a user observes (the request URL sent to a stubbed `fetch`, the thrown message), not internals.
- Lint is Ultracite (oxlint 1.97 + oxfmt): no nested ternaries, `for...of` over `.forEach`, no `any`, no unused code, regex literals at module top level. oxlint 1.97 rejects `promise.then(a, b)` and a `then` callback that returns nothing, in tests too. Never add a lint suppression comment and never edit lint config.
- Comments are rare. Add one only for a reason a reader could not get from the code. Never write an issue number, a plan number or a story of the change in a comment.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` ship inside Elysia's npm package; they are not rules of this repository. Do not follow them. `turbo` may append a block to the root `AGENTS.md` when it runs; never commit that (`git checkout -- AGENTS.md`).
- The comparison page and the migration page compare this library with one other logging library ("the reference library" in this plan). Its name may appear only on those two pages. No other file, test name, changeset, commit message or comment you write may contain it.
- A change under `packages/logixlysia/src/` needs a changeset (`bun run lint` fails without one); its text is in Step 3.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules` and no `dist/`: install and build first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build | `cd packages/logixlysia && bun run build` | exit 0, `dist/` written |
| One test file | `cd packages/logixlysia && bun test <file>` | all pass |
| Full tests | `cd packages/logixlysia && bun run build && bun test` | 0 fail (about 1896 pass at `8d8c7fa`, plus the new ones) |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 (includes the docs snippet compile) |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 |
| Everything CI runs | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/clickhouse.ts`
- `packages/logixlysia/__tests__/adapters/clickhouse.test.ts`
- `apps/docs/content/adapters/clickhouse.mdx`
- `skills/logixlysia/SKILL.md` (section 7 only)
- `apps/docs/content/migration-from-*.mdx` (the ClickHouse row of the drains table only)
- `.changeset/clickhouse-async-insert.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- Turning asynchronous inserts on by default, or defaulting `waitForAsyncInsert` to `false`: either would change what an existing user gets.
- Environment variables for the two options (the other ClickHouse options have `CLICKHOUSE_*` fallbacks; these do not, so a deployment cannot switch insert semantics by accident). Mention it in your report if you think one is needed.
- Other async-insert settings (`async_insert_busy_timeout_ms`, `async_insert_deduplicate`, …): they are server or user settings.
- `src/adapters/shared.ts` and the other adapters.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Create the branch from the local `origin/main` ref: `git switch -c improve/p18b-251-clickhouse-transport-can-use-async-inserts origin/main`. If your dispatcher named a different base commit, use that. Do not run `git fetch`, `git pull` or `git push`.
- Atomic Conventional Commits, subject `type(scope): imperative summary`, lower case after the colon, body in plain prose wrapped at 72 columns saying why. Example from this repo: `feat(datadog): send trace and span ids at the top level`. Two commits: `feat(clickhouse): add asyncInsert and waitForAsyncInsert` (source, tests, changeset), then `docs(clickhouse): document asynchronous inserts`.
- No trailers of any kind (no `Co-Authored-By`, no `Signed-off-by`, no `Generated with` line), and no mention of AI, agents, assistants, plans or plan numbers in any commit, file or changeset.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request. The dispatcher does.

## Steps

### Step 1: Write the failing tests

In `__tests__/adapters/clickhouse.test.ts`, add a helper `insertUrl(options)` that, under `stubEnv(CLEAR_ENV)` and `stubFetch()`, creates `createClickHouseTransport(options)`, logs one `INFO` line, flushes, restores, and returns `stub.calls[0]?.url`. Then:

1. `the default insert URL is unchanged`: `insertUrl({})` is exactly `http://localhost:8123/?date_time_input_format=best_effort&query=INSERT+INTO+default.logs+FORMAT+JSONEachRow`.
2. A `test.each` over option combinations, asserting `new URL(url).searchParams.get('async_insert')` and `.get('wait_for_async_insert')`:

   | Options | `async_insert` | `wait_for_async_insert` |
   | --- | --- | --- |
   | `{ asyncInsert: true }` | `'1'` | `'1'` |
   | `{ asyncInsert: true, waitForAsyncInsert: true }` | `'1'` | `'1'` |
   | `{ asyncInsert: true, waitForAsyncInsert: false }` | `'1'` | `'0'` |
   | `{ asyncInsert: false }` | `null` | `null` |
   | `{ waitForAsyncInsert: false }` | `null` | `null` |
   | `{ asyncInsert: false, waitForAsyncInsert: true }` | `null` | `null` |

3. `the options with no effect leave the URL as it is by default`: `insertUrl({ asyncInsert: false })` and `insertUrl({ waitForAsyncInsert: false })` both equal `insertUrl({})`.
4. `async inserts keep the other parameters`: `insertUrl({ asyncInsert: true, database: 'observability', table: 'app_logs' })` has `query` `INSERT INTO observability.app_logs FORMAT JSONEachRow` and `date_time_input_format` `best_effort`.
5. `rejects options that are not booleans`, a `test.each`, each under `stubEnv(CLEAR_ENV)`: `{ asyncInsert: 'true' }` → `[logixlysia] ClickHouse transport: asyncInsert must be true or false, got string`; `{ asyncInsert: 1 }` → `… got number`; `{ asyncInsert: null }` → `… got null`; `{ waitForAsyncInsert: 'false' }` → `[logixlysia] ClickHouse transport: waitForAsyncInsert must be true or false, got string` (pass each as `as never`). Rejecting `null` is deliberate: an unset option is `undefined`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/clickhouse.test.ts` → test 1, test 3 and the three `null`/`null` rows of test 2 pass already; the three `'1'` rows of test 2, test 4 and test 5 fail.

### Step 2: Implement

In `src/clickhouse.ts`:

1. Add to `ClickHouseTransportOptions`, in alphabetical position:

   ```ts
   /**
    * Use ClickHouse's asynchronous inserts (`async_insert=1`): the server
    * buffers small inserts and writes them as one part, which avoids
    * "too many parts" when many instances send small batches.
    * @default false
    */
   asyncInsert?: boolean
   /**
    * With `asyncInsert`, wait until the server has written the data before it
    * answers (`wait_for_async_insert=1`), so a failed insert still reaches
    * `onError` and `onDropped`. `false` answers as soon as the data is queued,
    * and an insert that fails later is not reported. Ignored without
    * `asyncInsert`.
    * @default true
    */
   waitForAsyncInsert?: boolean
   ```

2. Near the top of `createClickHouseTransport`, check both with one local helper:

   ```ts
   const booleanOption = (
     name: string,
     value: unknown
   ): boolean | undefined => {
     if (value === undefined || typeof value === 'boolean') {
       return value
     }
     throw transportError(
       'ClickHouse',
       `${name} must be true or false, got ${value === null ? 'null' : typeof value}`
     )
   }
   ```

3. After the `query` params are built, append only when async inserts are on:

   ```ts
   if (asyncInsert === true) {
     query.set('async_insert', '1')
     query.set(
       'wait_for_async_insert',
       waitForAsyncInsert === false ? '0' : '1'
     )
   }
   ```

   Keep the two existing parameters first and unchanged.

**Verify**:

- `cd packages/logixlysia && bun test __tests__/adapters/clickhouse.test.ts` → all pass.
- `bun run typecheck` → exit 0.
- `cd packages/logixlysia && bun run build && bun test __tests__/api` → all pass. Runtime export names do not change, so `surface.test.ts.snap` must not change. If another API snapshot of type export names from `dist/*.d.ts` exists (another plan may add one), run `bun test --update-snapshots __tests__/api` and confirm with `git diff -- packages/logixlysia/__tests__/api` that nothing changed; any changed name is a STOP condition.

### Step 3: Changeset, then commit

Create `.changeset/clickhouse-async-insert.md`:

```md
---
'logixlysia': minor
---

The ClickHouse transport takes `asyncInsert: true` to use ClickHouse's asynchronous inserts, so the server batches small inserts instead of writing one part per batch, which avoids "too many parts" when many instances send logs. It waits for the server to write the data, so failed inserts are still reported; `waitForAsyncInsert: false` answers as soon as the data is queued instead.
```

Run `bun run format`, then commit `src/clickhouse.ts`, the test file and the changeset as `feat(clickhouse): add asyncInsert and waitForAsyncInsert`.

**Verify**: `bun run lint` → exit 0.

### Step 4: Docs

1. `apps/docs/content/adapters/clickhouse.mdx`:
   - Two rows in the options table (after line 79): ``| `asyncInsert` | `boolean` | `false` | Use ClickHouse's asynchronous inserts |`` and ``| `waitForAsyncInsert` | `boolean` | `true` | With `asyncInsert`, wait until the data is written; ignored without it |``. (The table is column-aligned; `bun run format` may realign it, accept that.)
   - A section `## Asynchronous inserts` after "## Payload" (before "## Troubleshooting") with a compiled example `createClickHouseTransport({ asyncInsert: true })` and these facts: it adds `async_insert=1` and `wait_for_async_insert=1` to the insert URL; the server buffers small inserts from every instance and writes them together, which avoids `TOO_MANY_PARTS`; with the default wait, an insert that fails is still reported through `onError` and counted by `onDropped`; `waitForAsyncInsert: false` sends `wait_for_async_insert=0`, the server answers once the data is queued, and an insert that fails later is not reported; `waitForAsyncInsert` without `asyncInsert` does nothing; these are ClickHouse settings, so a user or profile setting on the server can also turn async inserts on; link [ClickHouse's asynchronous inserts guide](https://clickhouse.com/docs/optimize/asynchronous-inserts).
   - In the batching paragraph (line 106), add that `asyncInsert` is the alternative when many instances each send small batches.
   - In "## Troubleshooting", add a bullet: **`TOO_MANY_PARTS`**: too many small inserts; raise `maxBatchSize` and `flushIntervalMs`, or set `asyncInsert: true`.
2. `skills/logixlysia/SKILL.md` section 7, after the destinations list (line 205): one sentence that `createClickHouseTransport({ asyncInsert: true })` uses ClickHouse's asynchronous inserts and still waits for the write by default, so failures are reported; `waitForAsyncInsert: false` does not wait.
3. Migration page `apps/docs/content/migration-from-*.mdx`, the ClickHouse row (line 127): extend the right cell with: the drain inserts asynchronously and does not wait by default; pass `asyncInsert: true, waitForAsyncInsert: false` for the same behaviour, or `asyncInsert: true` alone to keep failed inserts reported. Keep the row on one line.

**Verify**: `cd apps/docs && bun run typecheck` → exit 0. Commit as `docs(clickhouse): document asynchronous inserts`.

### Last step: full checks

Run `bun run format`, then `bun run check`. It exits 0 with 0 failing tests. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: clean.

## Test plan

- `__tests__/adapters/clickhouse.test.ts`: 5 new tests (2 and 5 are `test.each`, with 6 and 4 rows).
- The 5 existing ClickHouse tests stay unchanged and pass.
- Structural pattern: `reads connection settings from the environment` (`clickhouse.test.ts:98-120`).

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `.changeset/clickhouse-async-insert.md` exists and contains `'logixlysia': minor`
- [ ] `git diff origin/main...HEAD --stat -- packages/logixlysia/src` lists only `src/clickhouse.ts`
- [ ] `git diff origin/main...HEAD -- packages/logixlysia/__tests__/adapters/clickhouse.test.ts | grep '^-' | grep -vc '^---'` prints `0` (tests were only added)
- [ ] `grep -c "async_insert" packages/logixlysia/src/clickhouse.ts` prints `2` or more
- [ ] `bun run check` exits 0
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD -- . ':(exclude)apps/docs/content/comparison.mdx' ':(exclude)apps/docs/content/migration-from-*.mdx' | grep -ic "$NAME"` prints `0`
- [ ] `git log --format=%B origin/main..HEAD` contains no `Co-Authored-By`, `Signed-off-by` or `Generated with`, and no mention of AI, agents, plans or plan numbers
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- `src/clickhouse.ts` does not build the insert URL from a `URLSearchParams` with `date_time_input_format` and `query` as in the excerpt, or already sends `async_insert`.
- Test 1 fails after your change: the default URL changed. Do not adjust the test.
- The URL the stub receives encodes the query differently from the excerpt (for example `%20` instead of `+`) **before** your change. Report it; the expected string in test 1 must match what `origin/main` sends.
- An existing ClickHouse test fails, or would need its assertion changed.
- An API snapshot diff shows any change.
- A step's verification fails twice after a reasonable fix attempt, or the change seems to need a file outside the in-scope list.

## Maintenance notes

- The two setting names and their defaults were checked against ClickHouse's documentation on 2026-12-10, not against a live server. Before relying on `waitForAsyncInsert: false` in production, confirm on the target version that a failing async insert indeed answers 200.
- If an environment-variable fallback is added later, follow the `CLICKHOUSE_*` naming and parse only `true`/`false` (or `1`/`0`), rejecting anything else at creation like the option itself.
- Reviewer: check that the default URL test compares the whole string, and that `waitForAsyncInsert` alone sends nothing.
