# Plan 199: The OTLP and HyperDX adapters accept an endpoint that already ends in `/v1/logs`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/otlp.ts packages/logixlysia/src/hyperdx.ts packages/logixlysia/src/adapters/otlp-core.ts packages/logixlysia/__tests__/adapters/otlp.test.ts packages/logixlysia/__tests__/adapters/hyperdx.test.ts apps/docs/content/adapters/otlp.mdx apps/docs/content/adapters/hyperdx.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

Many OTLP vendors show the full logs URL in their setup page, ending in `/v1/logs`. Both adapters always append `/v1/logs` to the `endpoint` they are given, so a pasted full URL posts to `/v1/logs/v1/logs`, the backend answers 404, a 404 is not retried, and every batch is lost. A probe on `bada614` showed both adapters requesting `/v1/logs/v1/logs` and reporting `HTTP 404`. The Loki adapter already appends its push path "unless the URL already ends with it". This plan gives the two OTLP adapters the same rule.

## Current state

`packages/logixlysia/src/otlp.ts:9` declares `const LOGS_PATH = '/v1/logs'`. Lines 64-80:

```ts
const resolveLogsUrl = (endpointOption: string | undefined): string => {
  if (endpointOption) {
    return `${stripTrailingSlashes(endpointOption)}${LOGS_PATH}`
  }
  const logsEndpoint = envString('OTEL_EXPORTER_OTLP_LOGS_ENDPOINT')
  if (logsEndpoint) {
    return logsEndpoint
  }
  const genericEndpoint = envString('OTEL_EXPORTER_OTLP_ENDPOINT')
  if (genericEndpoint) {
    return `${stripTrailingSlashes(genericEndpoint)}${LOGS_PATH}`
  }
```

`packages/logixlysia/src/hyperdx.ts:57-59` and `:72`:

```ts
  const endpoint = stripTrailingSlashes(
    options.endpoint ?? envString('HYPERDX_OTLP_ENDPOINT') ?? DEFAULT_ENDPOINT
  )
  ...
    url: `${endpoint}/v1/logs`
```

Both files already import `createOtlpCore` from `packages/logixlysia/src/adapters/otlp-core.ts`.

The rule to copy, `packages/logixlysia/src/loki.ts:141`:

```ts
const url = baseUrl.endsWith(PUSH_PATH) ? baseUrl : `${baseUrl}${PUSH_PATH}`
```

`OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` is used as given and must stay that way.

Docs that state the old rule: `apps/docs/content/adapters/otlp.mdx` lines 44, 75 and 103 (`- **\`404\`** — the endpoint should be the **base URL only**; the adapter appends \`/v1/logs\` itself.`), and `apps/docs/content/adapters/hyperdx.mdx`lines 59 and 81. The JSDoc at`otlp.ts:37`and`hyperdx.ts:18`says "the adapter appends`/v1/logs`".

Tests: `packages/logixlysia/__tests__/adapters/otlp.test.ts` and `hyperdx.test.ts`, which stub `fetch` with `stubFetch` from `__tests__/adapters/helpers.ts` and read the requested URL from the recorded calls.

## Commands you will need

Run from the repository root unless a row says otherwise. This machine has two cores, so run one test file while you iterate and the full check once at the end.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/<path>` | all pass |
| Fix formatting | `bun run format` | exit 0 |
| Lint and changeset check | `bun run lint` | exit 0 |
| Everything (lint, typecheck, build, all tests) | `bun run check` | exit 0, `0 fail` |

`bun run lint` runs oxlint and oxfmt through ultracite. Never disable a rule and never edit a lint or format config. Change the code until it passes.

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/adapters/otlp-core.ts`
- `packages/logixlysia/src/otlp.ts`
- `packages/logixlysia/src/hyperdx.ts`
- `packages/logixlysia/__tests__/adapters/otlp.test.ts`
- `packages/logixlysia/__tests__/adapters/hyperdx.test.ts`
- `apps/docs/content/adapters/otlp.mdx`
- `apps/docs/content/adapters/hyperdx.mdx`
- `.changeset/otlp-full-logs-url.md` (create)

**Out of scope** (do NOT touch):

- `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` handling: it is a full URL by the OpenTelemetry specification and is used unchanged.
- The Loki adapter.
- Request compression, retry statuses or any other OTLP option.

## Git workflow

- You are already on branch `fix/otlp-full-logs-url` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/otlp-full-logs-url.md` with exactly this shape, the bump being `patch`:

  ```md
  ---
  'logixlysia': patch
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing tests

In `otlp.test.ts` add cases asserting the URL the stubbed `fetch` received:

- `endpoint: 'http://collector:4318/v1/logs'` → `http://collector:4318/v1/logs`
- `endpoint: 'http://collector:4318/v1/logs/'` → `http://collector:4318/v1/logs`
- `OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318/v1/logs` (no option) → `http://collector:4318/v1/logs`
- `endpoint: 'http://collector:4318'` → `http://collector:4318/v1/logs` (unchanged; keep if a test already covers it)
- `endpoint: 'http://collector:4318/otlp'` → `http://collector:4318/otlp/v1/logs` (a base path is kept)

In `hyperdx.test.ts` add the first two cases for `endpoint` and one for `HYPERDX_OTLP_ENDPOINT`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/otlp.test.ts __tests__/adapters/hyperdx.test.ts` → the full-URL cases fail with a URL ending `/v1/logs/v1/logs`.

### Step 2: One helper, two callers

In `adapters/otlp-core.ts` export a function that takes a base URL, strips trailing slashes, and appends `/v1/logs` unless the result already ends with it. Use it in `resolveLogsUrl` for the `endpoint` option and for `OTEL_EXPORTER_OTLP_ENDPOINT`, and in `hyperdx.ts` for the resolved endpoint. Remove `LOGS_PATH` from `otlp.ts` if nothing else there uses it, so the path literal lives in one file. Update the two JSDoc comments to say "appends `/v1/logs` unless the URL already ends with it".

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters` → all pass. `grep -rn "v1/logs" packages/logixlysia/src --include=*.ts | grep -v "^packages/logixlysia/src/adapters/otlp-core.ts" | grep -v "\*"` → no code line outside `otlp-core.ts` builds the path (comment lines are fine).

### Step 3: Docs

In `otlp.mdx` and `hyperdx.mdx`, change each sentence that says `/v1/logs` is appended so it says the adapter appends `/v1/logs` unless the URL already ends with it. Rewrite the `404` troubleshooting bullet in `otlp.mdx` so it no longer blames a full URL: a 404 now means the collector does not serve OTLP logs at that path.

**Verify**: `grep -n "base URL only" apps/docs/content/adapters/otlp.mdx apps/docs/content/adapters/hyperdx.mdx` → no matches.

### Step 4: Changeset and full check

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- New URL cases in the two adapter test files, as listed in Step 1.
- Pattern: the existing endpoint tests in `otlp.test.ts`.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] New tests pass; the full-URL cases failed before Step 2
- [ ] `grep -n "base URL only" apps/docs/content/adapters/*.mdx` returns no matches
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- An existing test asserts that a full logs URL is doubled.

## Maintenance notes

- A base URL whose real path ends in `/v1/logs` and still wants `/v1/logs` appended is no longer expressible. That layout is not plausible; say so in the pull request, not in code.
- Reviewer: check `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` is still used byte for byte.
