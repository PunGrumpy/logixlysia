# Plan 227: A Loki label name or an HTTP header value that can never be sent fails when the transport is created

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8ef9232..HEAD -- packages/logixlysia/src/loki.ts packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters/loki.test.ts packages/logixlysia/__tests__/adapters/shared.test.ts apps/docs/content/adapters/loki.mdx apps/docs/content/adapters/overview.mdx`. If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug, dx
- **Planned at**: commit `8ef9232`, 2026-12-10

## Why this matters

Two configuration mistakes make every single send fail, and neither shows up until the first batch, where it looks like something else.

A Loki stream label name such as `app-name` or `k8s.namespace` is rejected by Loki with `400 invalid_labels`, which Loki documents as not retryable. The labels are static, so every push fails, forever, and each failure is reported as a failed batch rather than a configuration error.

An HTTP header whose value holds a line break, a NUL or a character above U+00FF (an API key pasted with a trailing newline from a secrets file, a tenant id with a non-Latin-1 character) makes `fetch` throw a `TypeError` before any request leaves. The adapter retries it with backoff and reports `request failed (TypeError)`, which reads like a network outage. Since an earlier pass the message no longer carries the value, which is right, but it also no longer says which header is wrong.

Both inputs are known when the transport is created. After this plan the factory throws there, with a message that names the label or the header and never prints a header value.

## Current state

All paths below that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/loki.ts` (155 lines) — the Loki adapter.

  ```ts
  // src/loki.ts:34-40
  export interface LokiTransportOptions extends BatchTransportOptions {
    /**
     * Extra static stream labels. Keep these low-cardinality — per-request
     * values belong in the log line, not in labels. `level` is always the
     * record's level.
     */
    labels?: Record<string, string>

  // src/loki.ts:79-88, the start of createLokiTransport
    const rawUrl = options.url ?? envString('LOKI_URL')
    if (!rawUrl) {
      throw transportError(
        'Loki',
        'missing URL. Set LOKI_URL or pass url to createLokiTransport()'
      )
    }

  // src/loki.ts:98-110, the headers
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (username && password) {
      headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
    } else if (password) {
      headers.Authorization = `Bearer ${password}`
    }
    if (tenantId) {
      headers['X-Scope-OrgID'] = tenantId
    }

  // src/loki.ts:125-130, inside body(): the labels are spread into every stream unchecked
    const streams = [...buckets.values()].map(bucket => ({
      stream: {
        ...options.labels,
        level: bucket.level,
        service_name: bucket.serviceName
      },
  ```

  (The audit cited `loki.ts:250` and `:336-340`; the file is 155 lines and the code is at the lines above.)

- `src/adapters/shared.ts` — `transportError(adapter, detail)` at line 176 builds `[logixlysia] <adapter> transport: <detail>`. `createAdapterTransport` at line 1034 is the one place every built-in adapter and the public `createHttpTransport` (line 1172) pass through:

  ```ts
  // src/adapters/shared.ts:1034-1054
  export const createAdapterTransport = (
    input: HttpTransportInput,
    failureStatus?: number
  ): AdapterTransport => {
    const { authorization, url } = splitCredentials(
      resolveEndpoint(input.name, input.url)
    )
    const headers =
      authorization === undefined || hasAuthorizationHeader(input.headers)
        ? input.headers
        : { ...input.headers, authorization }

    const positiveInteger = (name: string, value: number): number => {
      if (!Number.isInteger(value) || value < 1) {
        throw transportError(input.name, `${name} must be a positive integer, got ${value}`)
      }
  ```

  `headers` is then passed unchanged to every `postWithRetry` call (line 1139). The fetch failure path, confirmed at `src/adapters/shared.ts:479-489`:

  ```ts
    } catch (fetchError) {
      // The rejection and its cause can hold the full endpoint URL, query
      // string included, so neither travels with the error.
      const code = failureCode(fetchError)
      return retryOrRethrow(
        transportError(input.name, code ? `request failed (${code})` : 'request failed'),
        resolveRetryDelay(undefined, attempt)
      )
    }
  ```

- **Headers are static for every adapter.** Checked while planning: `HttpTransportInput.headers` is typed `Record<string, string>` (line 1010), and every caller builds it once in its factory: `src/axiom.ts:149`, `src/better-stack.ts:69`, `src/clickhouse.ts:109`, `src/datadog.ts:143`, `src/hyperdx.ts:55`, `src/loki.ts:98`, `src/posthog.ts:123` and `:203`, `src/sentry.ts:197`, and `src/adapters/otlp-core.ts:161` (merged from `OTEL_EXPORTER_OTLP_HEADERS` and options at creation). No adapter mutates the object after creation. So a check at creation sees exactly what every request sends.

- Behaviour checked while planning (Bun 1.4.5): `new Headers([['ok', 'a\nb']])` and a value with U+0100 throw `TypeError: Header 'ok' has invalid value`; `new Headers([['bad name', 'x']])` throws `Invalid header name: 'bad name'`; `''` as a name throws; a value with leading or trailing spaces is accepted and trimmed. A Datadog transport with an `apiKey` holding a newline is created without error, and its flush rejects with `[logixlysia] Datadog transport: request failed (TypeError)`.

- **Loki's rule**, checked through the Context7 documentation tool against `grafana/loki`: `docs/sources/operations/request-validation-rate-limits.md`, `invalid_labels`: "Label names may contain ASCII letters, numbers, as well as underscores. They must match the regex `[a-zA-Z_][a-zA-Z0-9_]*`. Label names beginning with __ are reserved for internal use." Outcome: stream rejected, HTTP 400, "Retryable: No". `troubleshoot-ingest.md` says the same ("Label names cannot start with `__`"). One page, `get-started/labels/_index.md`, also allows colons (`[a-zA-Z_:][a-zA-Z0-9_:]*`); the two validation pages, which describe what the push endpoint checks, do not. Follow the validation pages.

- Tests: `__tests__/adapters/loki.test.ts` (labels used at lines 65, 149, 194, 217, 236, all valid names) and `__tests__/adapters/shared.test.ts` (creation errors such as the positive-integer checks; follow those). `__tests__/adapters/better-stack.test.ts:243` (`reports an invalid value as the caller wrote it`) shows the style for a creation error message.

- Docs: `apps/docs/content/adapters/loki.mdx:65` (the `labels` row of the options table) and `:72` (the low-cardinality advice); `apps/docs/content/adapters/overview.mdx:62` (the "Endpoint safety" bullet, which already describes what fails at creation and the `request failed (<code>)` message).

Repo conventions that apply here:

- Tests use `bun:test` and assert the thrown message or the request the adapter sent. Write each test first and watch it fail.
- Lint is Ultracite (oxlint + oxfmt): regex literals at the top level, no `any`, no nested ternaries, `for...of`. Never add a suppression comment and never edit the lint config.
- Comments are rare and say only a reason the code cannot show; no plan numbers or change history.
- `node_modules/elysia/CLAUDE.md` and `AGENTS.md` are Elysia's, not this repository's; do not follow them. Never commit a `turbo` change to the root `AGENTS.md`.
- No file, test name, changeset or commit message may name another logging library.
- **Secrets in tests and messages.** A header value is often a credential. No error message may contain any part of a header value, and no test may hold a literal that looks like a real key: build fake values at run time (`['dd', 'key', 'x'.repeat(8)].join('-')`). Before each commit, `git diff --cached | grep -cE "AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.eyJ|[0-9a-f]{32,}"` prints 0.
- A change under `packages/logixlysia/src/` needs a changeset.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test <file>` | all pass |
| Package tests | `cd packages/logixlysia && bun run build && bun test` | 0 fail (1896 pass at `8ef9232` on Bun 1.4.5, plus yours) |
| Auto-format | `bun run format` | exit 0 |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 |
| Final gate | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/loki.ts`
- `packages/logixlysia/src/adapters/shared.ts` (`createAdapterTransport` and one new helper beside it)
- `packages/logixlysia/__tests__/adapters/loki.test.ts`
- `packages/logixlysia/__tests__/adapters/shared.test.ts`
- `apps/docs/content/adapters/loki.mdx` (lines 65 and 72)
- `apps/docs/content/adapters/overview.mdx` (one sentence in the "Endpoint safety" bullet at line 62)
- `.changeset/reject-bad-loki-labels-and-header-values.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- The fetch failure message at `shared.ts:479-489`: it stays as it is.
- Label values beyond their type (Loki accepts any UTF-8 value; length limits are per tenant).
- `level` and `service_name` in `labels`: the adapter overrides them today; keep that.
- Each adapter's own header building, and `src/http.ts`.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Work on the branch your worktree already has, at the base commit your dispatcher names. Do not rename it; do not run `git fetch`, `git pull` or `git push`. The dispatcher pushes it as `fix/reject-bad-labels-and-headers-at-creation`.
- Atomic Conventional Commits: write each test first and watch it fail, then commit it with its fix so every commit passes; docs and changeset in a last commit. Subject `type(scope): imperative summary`, lower case after the colon, body of two to four lines saying why. Example from this repo: `fix(loki): report a blocked push as a failed batch`.
- No AI attribution of any kind: no `Co-Authored-By`, no `Signed-off-by`, no "Generated with", and no mention of AI, agents, assistants, plans or plan numbers anywhere.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config. Never force push.
- Do NOT open a pull request.

## Steps

### Step 1: Loki label names are checked at creation

Tests first, in `__tests__/adapters/loki.test.ts`, a new `describe('labels checked at creation')`:

1. `test.each` over `app-name`, `k8s.namespace`, `1st`, `__internal`, `''`, `with space`, `région`, `a:b`: `createLokiTransport({ url: 'http://loki.test', labels: { [name]: 'x' } })` throws, and the message contains `invalid label name`, the name in quotes, and `[a-zA-Z_][a-zA-Z0-9_]*`.
2. `test.each` over `env`, `_team`, `A1_b`, `service_name`, `level`: creating the transport does not throw.
3. A label whose value is not a string at run time (`labels: { env: 3 } as unknown as Record<string, string>`) throws, and the message names `env` and says the value must be a string.
4. A transport created with valid labels still sends them on every stream (the existing test near line 65 covers this; leave it).

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/loki.test.ts` fails on 1 and 3, passes 2.

Then in `src/loki.ts`, right after the URL check in `createLokiTransport`:

- A top-level `const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/u`.
- For each `[name, value]` of `Object.entries(options.labels ?? {})`: if `!LABEL_NAME.test(name) || name.startsWith('__')`, throw `transportError('Loki', \`invalid label name '${name}': Loki accepts names that match [a-zA-Z_][a-zA-Z0-9_]* and do not start with __\`)`; if `typeof value !== 'string'`, throw `transportError('Loki', \`label '${name}' must have a string value\`)`.
- Update the `labels` JSDoc (line 35-39) with one sentence: names must match that pattern, and an invalid one throws when the transport is created.

**Verify**: the loki test file passes.

Commit: `fix(loki): reject an invalid label name when the transport is created`.

### Step 2: Header names and values are checked at creation

Tests first, in `__tests__/adapters/shared.test.ts`, next to the other creation-error tests:

1. `createHttpTransport({ body: () => '', headers: { 'X-Token': value }, name: 'Test', options: {}, url: 'https://ingest.test/v1' })` with `value` built at run time as a fake key plus `'\n'` throws. The message contains `X-Token`, says the value is not valid in an HTTP header, and contains no part of the value (assert that neither the part before nor the part after the newline appears in the message).
2. The same with a value holding `String.fromCodePoint(0x100)` and one holding a NUL: throws, names the header, no part of the value.
3. A header name that is not a token (`'bad name'`, `''`): throws, and the message says the header name is invalid.
4. A value with leading and trailing spaces: does not throw (fetch trims it today; keep that).
5. Through a built-in adapter: `createDatadogTransport({ apiKey: <fake>\n })` throws at creation and names `DD-API-KEY`; `createLokiTransport({ url, tenantId: 'a\nb' })` throws and names `X-Scope-OrgID`; neither message contains the value.
6. Credentials in the URL still become a valid `authorization` header and do not throw (an existing test may cover this; check `grep -n "Basic" __tests__/adapters/shared.test.ts`).

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/shared.test.ts` fails on 1, 2, 3 and 5.

Then in `src/adapters/shared.ts`:

- A helper beside `createAdapterTransport`, for example `assertSendableHeaders(adapter: string, headers: Record<string, string>): void`. For each `[name, value]` of `Object.entries(headers)`: `try { new Headers([[name, value]]) } catch { throw ... }`. Use the platform's own check rather than a hand-written character class, so the rule is exactly what `fetch` will apply, under Bun and under Node. Build the thrown error yourself with `transportError(adapter, ...)`; never pass on the platform's message or the caught error as `cause`, since a platform may quote the value in either.
- Tell the two failures apart without reading the platform message: first try `new Headers([[name, '']])`; if that throws, the name is invalid (`header name '<name>' is not a valid HTTP header name`); otherwise the value is (`header '<name>' has a value that is not valid in an HTTP header (a line break, a NUL or a character above U+00FF)`).
- Call it in `createAdapterTransport` on the final `headers` (after the URL credentials are merged), before the option checks, so it runs for every built-in adapter and for `createHttpTransport`.
- Bun's `new Headers` constructor throws a `TypeError`; a lint rule may object to `new` for a side effect only (`no-new`). If it does, assign the result (`const probe = new Headers(...)`) only if lint accepts an unused binding, otherwise call a helper that returns the `Headers` and ignore the return. Never add a suppression comment.

**Verify**: the shared test file passes; `bun test __tests__/adapters` passes with no changed expectation.

Commit: `fix(adapters): reject a header that fetch cannot send when the transport is created`.

### Step 3: Docs and changeset

- `apps/docs/content/adapters/loki.mdx:65`, the `labels` row: add "Names must match `[a-zA-Z_][a-zA-Z0-9_]*` and not start with `__`; an invalid name throws when the transport is created." Near line 72, after the low-cardinality advice, one sentence: Loki rejects a push with an invalid label name and does not accept a retry, so the adapter checks names up front.
- `apps/docs/content/adapters/overview.mdx:62`, the "Endpoint safety" bullet: one sentence that a header name or value `fetch` cannot send (a line break, a NUL or a character above U+00FF in the value) throws when the transport is created, and that the message names the header, never its value.
- `.changeset/reject-bad-loki-labels-and-header-values.md`:

  ```md
  ---
  'logixlysia': patch
  ---

  A Loki label name that Loki rejects, such as `app-name` or `k8s.namespace`, now throws when `createLokiTransport` is called. Before, the transport was created and every push failed with a 400 that Loki does not let a client retry. Every HTTP adapter, and `createHttpTransport`, now also throws at creation when a header name is invalid or a header value holds a line break, a NUL or a character above U+00FF, such as an API key read from a file with its trailing newline. Before, every batch failed with `request failed (TypeError)`, which looked like a network error. The message names the header and never includes its value.
  ```

**Verify**: `cd apps/docs && bun run typecheck` exits 0.

Commit: `docs(adapters): say which labels and header values fail at creation`.

### Last step: full gate

`bun run format`, then `bun run check` exits 0. `git checkout -- AGENTS.md` if `turbo` touched it. `git status --short` is empty.

## Test plan

- New tests in `__tests__/adapters/loki.test.ts` (step 1) and `__tests__/adapters/shared.test.ts` (step 2).
- Existing adapter tests pass without changed expectations.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun run check` exits 0
- [ ] `grep -c "invalid label name" packages/logixlysia/src/loki.ts` prints 1
- [ ] `grep -c "new Headers" packages/logixlysia/src/adapters/shared.ts` prints at least 1
- [ ] `git diff 8ef9232..HEAD | grep -cE "AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.eyJ|[0-9a-f]{32,}"` prints 0
- [ ] `git diff --name-only 8ef9232..HEAD` lists only in-scope files
- [ ] `git log --format=%B 8ef9232..HEAD | grep -ciE "co-authored|generated with|claude|\bai\b|plan [0-9]"` prints 0

## STOP conditions

Stop and report back (do not improvise) if:

- The drift check fails, or the code does not match the excerpts.
- Any adapter turns out to compute or change a header after creation (search `headers` in `src/*.ts` and `src/adapters/*.ts` again). A creation-time check would then miss what is actually sent.
- An existing test creates a transport with a header value or label name that is now rejected. Report the test; do not change it.
- `new Headers` under Bun 1.3.14 (if you can run it) or under Node (`__tests__/api/node-entries.test.ts` runs the build under Node) accepts a value the other rejects in a way your tests see.
- Lint requires a suppression comment for the `Headers` probe.

## Maintenance notes

- A new adapter that builds headers per request (for example a token that refreshes) would bypass the creation check. `HttpTransportInput.headers` being a plain record is what keeps the check complete; changing it to a function needs a per-request check too.
- Loki may one day accept UTF-8 label names, as Prometheus 3 does. If it does, `LABEL_NAME` is the one place to relax.
