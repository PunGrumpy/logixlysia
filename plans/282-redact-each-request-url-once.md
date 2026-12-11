# Plan 282: With `autoRedact`, a request's URL and method are redacted once per request, not once per line

> **Note after execution**: the redacted copy reads headers at the request's first log line, so a header set later on a `Request` the user built does not reach later lines. A value can go missing that way, but none leaks. The 282 review record in `plans/README.md` says the same.

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/logger/emit.ts packages/logixlysia/src/utils/redact.ts packages/logixlysia/__tests__/plugin/redacted-request-consumers.test.ts` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

`autoRedact: true` is on in the `prod` preset, so it is the common production setting. For every record it writes, the logger builds a redacted copy of the request: the URL is parsed, each path segment and query value is checked against the sensitive keys and patterns, and the method is checked too. A request's URL and method never change while it is logged, and the rules are fixed for a plugin instance, so every line after the first repeats the same work. A request that writes five lines plus its access line redacts the same URL six times.

Measured at `1f3f0d3` (Bun 1.4.5, 5 `log.info` lines + access line per request, transports only, best of 7 rounds of 5000 requests): 51.5 µs per request with `autoRedact`, 28.9 µs with a per-request cache of the redacted copy, 16.3 µs with `autoRedact` off. A second run on a busier machine gave 119.5 µs and 48.9 µs. After this plan each plugin instance redacts a request's URL and method once and reuses the copy for every later line. Output does not change.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**Where the copy is made**, `src/logger/emit.ts:156-196`, inside `writeRecord`, which runs for every record that is written (not for one that sampling drops or buffers; a buffered record is written later through the same function):

```ts
// src/logger/emit.ts:168-196
const { config } = options

const dataWithContext = mergeLogDataContext(
  data,
  contextStore.peekContext(request)
)
const redactRules =
  config?.autoRedact === true
    ? { keys: config.redactKeys, patterns: config.redactPatterns }
    : undefined
const logData = redactRules
  ? redact(dataWithContext, redactRules)
  : dataWithContext
const logRequest = redactRules ? redactRequest(request, redactRules) : request

const precomputed = computePrecomputedLogParts(
  store,
  logRequest,
  sinks.needsUrlParts,
  durationOverride,
  loggedAt
)
// Read from `request`: the redacted copy is a different object.
const route = routeOf(request)
if (route !== undefined) {
  precomputed.route = redactRules
    ? redactString(route, redactRules.patterns)
    : route
}
```

`logData` (the record's own data and context) does change from line to line and stays redacted per record. Only `logRequest` is cached by this plan.

**The copy**, `src/utils/redact.ts:1308-1324`:

```ts
export const redactRequest = (
  request: Request,
  rules?: RedactRules
): LoggedRequest => {
  let headers: Headers | undefined
  return {
    get headers() {
      headers ??= redactHeaders(request.headers, rules)
      return headers
    },
    method: redactText(request.method, rules),
    url: redactSerializedUrl(request.url, rules)
  }
}
```

The headers are already redacted lazily, once per copy. Caching the copy also caches them per request.

**Per-instance state that `emit` already receives.** `Sinks` (`src/logger/emit.ts:27-34`) is built once per plugin instance by `resolveSinks(config)` (`:36-60`) and passed into every `emit` call: `src/index.ts:515` builds it for the plugin and hands the same object to the plugin's logger; `src/logger/index.ts:227` builds one for `createLogger`. `src/logger/handle-http-error.ts:59` passes the same `sinks` through. It already carries config-derived state (`pathFilter`).

```ts
// src/logger/emit.ts:27-34
export interface Sinks {
  hasFileLogging: boolean
  hasInternalLogger: boolean
  hasTransports: boolean
  isEffectivelyDisabled: boolean
  needsUrlParts: boolean
  pathFilter?: PathFilter
}
```

The cache must be per instance, not module-level: two plugin instances can log the same `Request` with different `redactKeys` or `redactPatterns` (an app built from modules that each mount the plugin). A module-level cache would hand the second instance the first instance's copy.

`EmitInput.request` is typed `RequestInfo`, which is `Request` (`src/types/core.ts:6`).

A prototype of this plan (the `Sinks` field and a `WeakMap` per instance, as in Step 2) passed the whole package suite at `1f3f0d3`: 2299 pass, 0 fail.

**Test to model after**: `__tests__/plugin/redacted-request-consumers.test.ts` (one test, 80 lines). It builds a logger with `createLogger` from `../../src/logger`, logs one request carrying secrets in its path, query and headers, and checks the JSON console line, the transport `meta.request` and the file line all show the redacted URL and none of the secrets.

Repo conventions that apply here:

- Tests use `bun:test`; `spyConsole` from `__tests__/_helpers/console.ts` restored in `finally`; `waitFor` from `__tests__/_helpers/wait-for.ts` before asserting on file output.
- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append a block to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/plugin/redacted-request-consumers.test.ts` | all pass |
| Package suite | `cd packages/logixlysia && bun test` | 0 fail |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/logger/emit.ts`
- `packages/logixlysia/__tests__/plugin/redacted-request-consumers.test.ts`
- `.changeset/redact-each-request-once.md` (create)

**Out of scope** (do NOT touch):

- `src/utils/redact.ts`: `redactRequest` stays as it is; only how often it is called changes.
- Caching `logData` or the route: the data changes per record, and the route is a cheap string check.
- WebSocket redaction (`src/websocket/wrap-ws.ts`) and the pino path (`src/logger/index.ts:86`).
- Docs: there is no user-visible change, so no docs page changes.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p19b-282-redact-request-once` from `origin/main`.
- Conventional Commits, lower case after the colon, a body that says why with the numbers from Step 4. Example from this repo: `perf(output): ...` or `fix(desertant): report each failure kind without the error's content`. NO attribution trailers of any kind and no mention of AI, agents, plans or plan numbers.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do not push and do not open a pull request.

## Steps

### Step 1: Pin the output with tests

Add three tests to `__tests__/plugin/redacted-request-consumers.test.ts`. They pass before and after the change; they guard that caching changes nothing a user sees.

1. `every line of a request carries the same redacted request` — `createLogger({ config: { autoRedact: true, consoleFormat: 'json', disableFileLogging: true, logQueryParams: true, transports: [{ log: transport }] } })` (without `logQueryParams` the query is dropped from `url`), one `Request` for `http://localhost/users/user@example.com?token=abc.def.ghi&page=2` with an `authorization` header. Log three lines on it (`logger.info(request, 'one')`, `'two'`, `logger.warn(request, 'three')`). Every JSON console line and every transport `meta.request` equals `{ method: 'GET', url: 'http://localhost/users/[REDACTED]?token=redacted&page=2' }` (the same value the existing test expects for this URL), and none contains `abc.def.ghi` or `user@example.com`.
2. `two loggers with different rules redact the same request by their own rules` — two loggers with `autoRedact: true`, `logQueryParams: true`, `disableInternalLogger: true`, own transports; the second also has `redactKeys: ['page']`. Log the same `Request` for `http://localhost/orders?page=7&sort=asc` on the first, then the second, then the first again. The first logger's `meta.request.url` both times is `http://localhost/orders?page=7&sort=asc`; the second's is `http://localhost/orders?page=redacted&sort=asc` (both values observed at `1f3f0d3` and on the prototype).
3. `a later line sees the headers redacted as the first did` — `createLogger({ config: { autoRedact: true, disableFileLogging: true, customLogFormat: '{method} {pathname} {ip}', ip: true } })`, spy `console.info`, one `Request` for `http://localhost/a` with `x-forwarded-for: '203.0.113.7, 10.0.0.2'`, two `logger.info` lines on it. Both lines equal `GET     /a [REDACTED]` (observed at `1f3f0d3`) and neither contains `203.0.113.7`.

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin/redacted-request-consumers.test.ts` → 0 fail on the unchanged source. If one fails, fix the test's expectation from what `main` prints, never the source.

Commit: `test(output): pin the redacted request on every line and per instance`.

### Step 2: Redact a request once per instance

In `src/logger/emit.ts`:

1. Import `RedactRules` as a type next to `LoggedRequest` (`import type { LoggedRequest, RedactRules } from '../utils/redact'`).
2. Above `Sinks`, add:

   ```ts
   /** With `autoRedact`: the instance's rules, and each request's redacted copy. */
   interface Redaction {
     requests: WeakMap<RequestInfo, LoggedRequest>
     rules: RedactRules
   }
   ```

   and a `redaction?: Redaction` member to `Sinks` (keep members sorted).

3. In `resolveSinks`, add to the returned object:

   ```ts
   redaction: config?.autoRedact === true
     ? {
         requests: new WeakMap(),
         rules: { keys: config.redactKeys, patterns: config.redactPatterns }
       }
     : undefined
   ```

4. Above `writeRecord`, add:

   ```ts
   // A request's URL, method and headers do not change while it is logged,
   // and the rules are fixed per instance, so one copy serves every line.
   const redactedRequest = (
     redaction: Redaction,
     request: RequestInfo
   ): LoggedRequest => {
     let copy = redaction.requests.get(request)
     if (copy === undefined) {
       copy = redactRequest(request, redaction.rules)
       redaction.requests.set(request, copy)
     }
     return copy
   }
   ```

5. In `writeRecord`, replace the `redactRules` block (`:174-181`) with `const { redaction } = sinks`, `redact(dataWithContext, redaction.rules)` when `redaction` is set, and `const logRequest = redaction ? redactedRequest(redaction, request) : request`. In the route block (`:193-195`) use `redaction.rules.patterns`. `config` is still used by `writeRecord` for `logFilePath`; keep `const { config } = options`.

**Verify**: `bun run typecheck` → exit 0. `cd packages/logixlysia && bun test` → 0 fail. `grep -n "redactRules" packages/logixlysia/src/logger/emit.ts` → prints nothing.

### Step 3: Benchmark before and after

Write this script to a file outside the repository, for example `/tmp/bench-redact.ts` (do not commit it):

```ts
const [repo, src] = [process.argv[2], process.argv[3]]
const { Elysia } = await import(`${repo}/node_modules/elysia`)
const { logixlysia } = await import(`${src}/index.ts`)
const sink = { log: () => {} }
const make = (autoRedact: boolean) =>
  new Elysia()
    .use(
      logixlysia({
        config: { autoRedact, transports: [sink], useTransportsOnly: true }
      })
    )
    .get('/v1/users/:id/orders', ({ log }) => {
      for (let i = 0; i < 5; i++) log.info('step', { i, region: 'eu-west-1' })
      return 'ok'
    })
const url =
  'https://api.example.com/v1/users/12345/orders?page=2&limit=50&sort=desc'
const apps = { off: make(false), on: make(true) }
const best: Record<string, number> = {}
for (let round = 0; round < 8; round++) {
  for (const [name, app] of Object.entries(apps)) {
    const n = 5000
    const start = performance.now()
    for (let i = 0; i < n; i++) await app.handle(new Request(url))
    const us = ((performance.now() - start) * 1000) / n
    if (round > 0) best[name] = Math.min(best[name] ?? Infinity, us)
  }
}
console.log(
  Object.entries(best)
    .map(([k, v]) => `${k}=${v.toFixed(1)}us`)
    .join(' ')
)
```

Run it against the base and against your branch, from the repository root:

```sh
git worktree add /tmp/bench-base origin/main
ln -s "$PWD/node_modules" /tmp/bench-base/node_modules
bun /tmp/bench-redact.ts "$PWD" /tmp/bench-base/packages/logixlysia/src
bun /tmp/bench-redact.ts "$PWD" "$PWD/packages/logixlysia/src"
git worktree remove --force /tmp/bench-base
```

**Verify**: on your branch, `on` is lower than on the base by at least 25%, and `off` is within noise (±15%) of the base. Record both lines of output; they go in the commit body. If `on` did not improve by 25%, STOP and report both outputs.

Commit: `perf(output): redact a request's url and method once per request` (source). Body: why it was repeated work, that the cache is per instance because rules differ per instance, and the two benchmark lines (base and branch).

### Step 4: Changeset

Create `.changeset/redact-each-request-once.md`:

```md
---
'logixlysia': patch
---

With `autoRedact` on, which the `prod` preset sets, a request's URL, method and headers are redacted once per request instead of once per line, so a request that writes several lines spends less time logging. The output is unchanged.
```

**Verify**: `bun run lint` → exit 0. If it asks for the changeset in the `perf` commit, amend nothing: add it in a new commit `chore(changeset): note the redaction speed-up`, or move it into the `perf` commit before that commit is made.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Three tests in `__tests__/plugin/redacted-request-consumers.test.ts`: same redacted request on every line, per-instance rules on a shared request, headers redacted on later lines. They are written first and pass before and after the change, which is what "output unchanged" means here.
- The whole package suite (redaction, sampling replay, JSON line, file line tests) passes unchanged.
- Step 3's benchmark gives the before and after numbers.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "redactRules" packages/logixlysia/src/logger/emit.ts` prints nothing
- [ ] `grep -n "requests: new WeakMap" packages/logixlysia/src/logger/emit.ts` prints one line
- [ ] `cd packages/logixlysia && bun test` reports 0 fail
- [ ] The `perf` commit body holds the base and branch benchmark lines
- [ ] `.changeset/redact-each-request-once.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- A Step 1 test fails after Step 2: the cache changed output.
- Test 2 shows the second logger getting the first logger's copy (or the reverse).
- Any code outside `emit.ts` builds a `Sinks` object by hand and fails to typecheck (`grep -rn "isEffectivelyDisabled:" packages/logixlysia/src packages/logixlysia/__tests__`; at `1f3f0d3` only `resolveSinks` does).
- The benchmark shows less than a 25% gain with `autoRedact` on.

## Maintenance notes

- The copy is cached per plugin instance in `sinks.redaction.requests`, keyed by the `Request`, and is collected with it. If a future option lets rules change at run time, the cache must be cleared then.
- The redacted copy reads `request.headers` on first use. Request headers do not change after the request arrives; if that ever stops holding, the headers getter must not be cached.
- A reviewer should check that the cache is per instance (on `Sinks`), not module-level.
