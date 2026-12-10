# Plan 250: OTLP and HyperDX records can carry OpenTelemetry semantic-convention attributes

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- packages/logixlysia/src/adapters/otlp-core.ts packages/logixlysia/src/otlp.ts packages/logixlysia/src/hyperdx.ts packages/logixlysia/src/posthog.ts packages/logixlysia/__tests__/adapters/otlp.test.ts packages/logixlysia/__tests__/adapters/hyperdx.test.ts apps/docs/content/adapters/otlp.mdx apps/docs/content/adapters/hyperdx.mdx skills/logixlysia/SKILL.md 'apps/docs/content/migration-from-*.mdx'` If a source or test file in this list changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition. A change to the docs files elsewhere than the lines quoted here is fine.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW (opt-in; the default body must stay byte-identical)
- **Depends on**: none. Plans 248, 249 and 251 of this pass also edit `skills/logixlysia/SKILL.md` and the migration page, in other sections; a textual conflict there is resolved by keeping both sides.
- **Category**: direction
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

The OTLP and HyperDX transports send each record's meta as flattened attributes under this library's own names: `request.method`, `status`, `error.name`, `context.ai.model`. OpenTelemetry backends build their HTTP, exception and LLM views from the semantic-convention names instead (`http.request.method`, `http.response.status_code`, `exception.type`, `gen_ai.request.model`), so those views stay empty for logs from this library even though the data is on the wire. After this plan, `semanticConventions: true` on either transport adds the convention names next to the current ones. Nothing is renamed or removed, the option is off by default, and with it off the request body is byte-identical to today's.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia`.

- `src/adapters/otlp-core.ts` (170 lines) builds the OTLP JSON body for three transports: OTLP (`src/otlp.ts:100`), HyperDX (`src/hyperdx.ts:54`) and PostHog Logs (`src/posthog.ts:194`, which passes its own `attributes` callback). Relevant parts:

  ```ts
  // src/adapters/otlp-core.ts:20-45
  interface OtlpAnyValue {
    boolValue?: boolean
    doubleValue?: number
    intValue?: string
    stringValue?: string
  }

  const toOtlpValue = (value: FlatValue): OtlpAnyValue => {
    if (typeof value === 'boolean') {
      return { boolValue: value }
    }
    if (typeof value === 'number') {
      return Number.isSafeInteger(value)
        ? { intValue: String(value) }
        : { doubleValue: value }
    }
    return { stringValue: value }
  }

  const toOtlpAttributes = (
    flat: Record<string, FlatValue>
  ): { key: string; value: OtlpAnyValue }[] =>
    Object.entries(flat).map(([key, value]) => ({
      key,
      value: toOtlpValue(value)
    }))

  // src/adapters/otlp-core.ts:104-112
  export interface OtlpCoreInput {
    attributes?: (entry: LogEntry) => Record<string, FlatValue>
    headers: Record<string, string>
    name: string
    options: BatchTransportOptions
    resourceAttributes: Record<string, string>
    serviceName: string
    url: string
  }

  // src/adapters/otlp-core.ts:132-145
    const recordAttributes = (entry: LogEntry): Record<string, FlatValue> => {
      const flat = flattenMeta(entry.meta)
      return input.attributes ? { ...flat, ...input.attributes(entry) } : flat
    }

    const body = (entries: LogEntry[]): string =>
      JSON.stringify({
        resourceLogs: [
          {
            resource: { attributes: resourceAttributes },
            scopeLogs: [
              {
                logRecords: entries.map(entry => ({
                  attributes: toOtlpAttributes(recordAttributes(entry)),
  ```

  `FlatValue` is `boolean | number | string` (`src/adapters/shared.ts:1176`). `flattenMeta` (`shared.ts:1248`) joins nested keys with `.`; `tryParseUrl` (`shared.ts:204`) returns a `URL` or `undefined`; `transportError(adapter, detail)` (`shared.ts:176`) builds `[logixlysia] <adapter> transport: <detail>`, the message every adapter uses for a bad option.

- `src/otlp.ts:29-57` `OtlpTransportOptions extends BatchTransportOptions` (`endpoint`, `headers`, `resourceAttributes`, `serviceName`); `src/hyperdx.ts:7-33` `HyperDXTransportOptions` (`apiKey`, `endpoint`, `resourceAttributes`, `serviceName`). Neither has a boolean option yet, and no adapter checks a boolean option today; the shared numeric checks are in `createAdapterTransport` (`shared.ts:1046-1089`), for example `` `${name} must be a positive integer, got ${value}` ``.
- What is on the wire today. A probe at `8d8c7fa` ran the real plugin (`logixlysia({ config: { transports: [createOtlpTransport({ endpoint })], useTransportsOnly: true } })`) with `fetch` stubbed, and printed each record's attribute keys and values:

  ```text
  access line, GET https://api.example.com/ok?token=sk_live_abc&q=hello… with mergeAIMetrics(log, { model: 'm1', provider: 'p1', inputTokens: 10, outputTokens: 5, finishReason: 'stop' }):
    request.method="GET" | request.url="https://api.example.com/ok" | status={intValue:"200"} |
    context.ai.calls | context.ai.finishReason="stop" | context.ai.inputTokens={intValue:"10"} |
    context.ai.model="m1" | context.ai.outputTokens={intValue:"5"} | context.ai.provider="p1" | durationMs={doubleValue}
  thrown Error('kaboom'):
    request.method | request.url | error.message | error.name="Error" | error.stack | message | status={intValue:"500"} | durationMs
  thrown HttpError(402, 'Card declined', { code: 'X' }) (logged at WARNING):
    request.method | request.url | error.code | error.message | error.name="HttpError" | error.status={intValue:"402"} | message | status={intValue:"402"} | durationMs
  ```

- What `request.url` carries, from the same probe: **without** `logQueryParams` the query is dropped (`https://api.example.com/ok`). With `logQueryParams: true` it is the full URL. With `logQueryParams: true, autoRedact: true` it is the redacted URL: `https://api.example.com/ok?token=redacted&q=hello&email=%5BREDACTED%5D&password=redacted`, and `redactKeys: ['q']` adds `q=redacted`. The redaction runs before the transport (`src/utils/redact.ts:1241-1256`, `redactRequest`). So a `url.query` derived from the record's own `request.url` can only hold what `request.url` already sends: nothing unless the user turned on `logQueryParams`, and the redacted query when redaction is on. This plan therefore adds `url.query`.
- Tests: `__tests__/adapters/otlp.test.ts` (547 lines) and `__tests__/adapters/hyperdx.test.ts` (219 lines), both with `stubEnv`/`stubFetch` from `__tests__/adapters/helpers.ts`, an `OtlpPayload` interface, and the pattern `transport.log(level, message, meta)`, `await transport.flush()`, `JSON.parse(stub.calls[0]?.body)`. `sends a whole number past the safe-integer range as doubleValue` (`otlp.test.ts:314`) shows how to read one attribute by key. `transport.log` takes a fourth argument `{ time: Date }` (`shared.ts:1162-1168`), which fixes `timeUnixNano` so two bodies can be compared byte for byte.
- Docs: `apps/docs/content/adapters/otlp.mdx` (options table lines 64-69, "## Payload" line 73), `apps/docs/content/adapters/hyperdx.mdx` (options table 56-61, "## Payload" 65-77), `skills/logixlysia/SKILL.md` "## 7. Destinations" (lines 186-263; the list of subpaths is line 205), the migration page `apps/docs/content/migration-from-*.mdx` (exactly one file matches) drains table (lines 119-131; the OTLP row is line 131).

The attribute names, checked on 2026-12-10 against the OpenTelemetry semantic conventions (`open-telemetry/semantic-conventions` registry pages via Context7, and the GenAI registry in `open-telemetry/semantic-conventions-genai`, `docs/registry/attributes/gen-ai.md`):

| Target | Source in the flattened record | Type sent | Stability |
| --- | --- | --- | --- |
| `http.request.method` | `request.method` (string) | string | Stable |
| `url.path` | pathname of `request.url` | string | Stable |
| `url.scheme` | scheme of `request.url`, without `:` | string | Stable |
| `url.query` | query of `request.url`, without `?`, only when not empty | string | Stable |
| `http.response.status_code` | `status`, when a safe integer | int | Stable |
| `exception.type` | `error.name` (string) | string | Stable |
| `exception.message` | `error.message` (string) | string | Stable |
| `exception.stacktrace` | `error.stack` (string) | string | Stable |
| `gen_ai.request.model` | `context.ai.model` (string) | string | Development |
| `gen_ai.provider.name` | `context.ai.provider` (string) | string | Development |
| `gen_ai.usage.input_tokens` | `context.ai.inputTokens`, when a safe integer | int | Development |
| `gen_ai.usage.output_tokens` | `context.ai.outputTokens`, when a safe integer | int | Development |
| `gen_ai.response.finish_reasons` | `context.ai.finishReason` (string) | string[] (one element) | Development |

The `gen_ai.*` names are marked **Development** and have moved out of the main conventions repository into `open-telemetry/semantic-conventions-genai`; the main repository now lists them as "Deprecated — moved". They can still be renamed. The docs must say so.

Two more facts the docs must state: `context.ai.*` holds the request's totals and its last call's model, provider and finish reason, while the conventions describe one model operation; and `gen_ai.provider.name` gets the AI SDK's provider string as is (such as `openai.chat`), which may not match the conventions' list of well-known values (`openai`, `anthropic`, …).

Repo conventions that apply here:

- Bun 1.3.14 workspaces. Tests use `bun:test`, live in `packages/logixlysia/__tests__/<area>/*.test.ts`, and assert what a user observes (here the request body sent to a stubbed `fetch`, and the thrown message), not internals.
- Lint is Ultracite (oxlint 1.97 + oxfmt): no nested ternaries, `for...of` over `.forEach`, no `any`, no unused code, regex literals at module top level. oxlint 1.97 rejects `promise.then(a, b)` and a `then` callback that returns nothing, in tests too. Never add a lint suppression comment and never edit lint config.
- Comments are rare. Add one only for a reason a reader could not get from the code. Never write an issue number, a plan number or a story of the change in a comment.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` ship inside Elysia's npm package; they are not rules of this repository. Do not follow them. `turbo` may append a block to the root `AGENTS.md` when it runs; never commit that (`git checkout -- AGENTS.md`).
- The comparison page and the migration page compare this library with one other logging library ("the reference library" in this plan). Its name may appear only on those two pages. No other file, test name, changeset, commit message or comment you write may contain it.
- A change under `packages/logixlysia/src/` needs a changeset (`bun run lint` fails without one); its text is in Step 4.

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

- `packages/logixlysia/src/adapters/otlp-core.ts`
- `packages/logixlysia/src/otlp.ts`, `packages/logixlysia/src/hyperdx.ts` (the option, its JSDoc, passing it to the core)
- `packages/logixlysia/__tests__/adapters/otlp.test.ts`, `packages/logixlysia/__tests__/adapters/hyperdx.test.ts`
- `apps/docs/content/adapters/otlp.mdx`, `apps/docs/content/adapters/hyperdx.mdx`
- `skills/logixlysia/SKILL.md` (section 7 only)
- `apps/docs/content/migration-from-*.mdx` (the OTLP row of the drains table only)
- `.changeset/otlp-semantic-conventions.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `src/posthog.ts` and its tests. PostHog Logs shares the core but does not get the option; its body must not change.
- Renaming or removing any current attribute, and turning the option on by default.
- More convention attributes (`http.route`, `gen_ai.operation.name`, `server.address`, `deployment.environment.name` on the resource, …). List any you think worth adding in your report.
- `src/adapters/shared.ts` (`FlatValue`, `flattenMeta`): the array value is built in `otlp-core.ts` only.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Create the branch from the local `origin/main` ref: `git switch -c improve/p18b-250-otlp-records-can-carry-semantic-convention-attributes origin/main`. If your dispatcher named a different base commit, use that. Do not run `git fetch`, `git pull` or `git push`.
- Atomic Conventional Commits, subject `type(scope): imperative summary`, lower case after the colon, body in plain prose wrapped at 72 columns saying why. Example from this repo: `feat(datadog): send trace and span ids at the top level`. Two commits: `feat(otlp): add semantic convention attributes behind an option` (source, tests, changeset), then `docs(otlp): document the semanticConventions option`.
- No trailers of any kind (no `Co-Authored-By`, no `Signed-off-by`, no `Generated with` line), and no mention of AI assistants, agents, plans or plan numbers in any commit, file or changeset. (`gen_ai` attributes are the feature; naming them is fine.)
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request. The dispatcher does.

## Steps

### Step 1: Write the failing tests

In `__tests__/adapters/otlp.test.ts`, add a `describe('semanticConventions', …)` block. Add a helper that creates `createOtlpTransport({ endpoint: 'http://collector:4318', ...options })` under `stubEnv(CLEAR_ENV)` and `stubFetch()`, logs the given `(level, message, meta)` with `{ time: new Date(0) }` as the fourth argument, flushes, and returns `{ body: stub.calls[0]?.body, attributes }` where `attributes` is the first record's attribute list. Tests:

Access-line meta for tests 1 and 12: `{ request: { method: 'GET', url: 'https://api.example.com/users/42' }, status: 200, durationMs: 12.5, context: { ai: { model: 'm1', provider: 'p1', inputTokens: 10, outputTokens: 5, finishReason: 'stop' } } }`.

1. `off by default: the body is the same as with the option false`: log the access-line meta with no option and with `semanticConventions: false`; the two `body` strings are `toBe`-equal, and the attribute keys of the first equal exactly `['request.method', 'request.url', 'status', 'durationMs', 'context.ai.model', 'context.ai.provider', 'context.ai.inputTokens', 'context.ai.outputTokens', 'context.ai.finishReason']` (the flattened meta, in insertion order; nothing added).
2. `adds the HTTP and URL attributes to an access line`: meta `{ request: { method: 'GET', url: 'https://api.example.com/users/42' }, status: 200, durationMs: 12.5 }` with `semanticConventions: true` → `http.request.method` `{ stringValue: 'GET' }`, `url.path` `{ stringValue: '/users/42' }`, `url.scheme` `{ stringValue: 'https' }`, `http.response.status_code` `{ intValue: '200' }`, no `url.query` key; and `request.method`, `request.url`, `status` are still present with their old values.
3. `adds url.query from the logged URL`: `request.url` `'http://localhost/search?q=shoes&token=redacted'` → `url.query` `{ stringValue: 'q=shoes&token=redacted' }`, `url.path` `/search`.
4. `url.query holds only what request.url already sends`: a real plugin, `logixlysia({ config: { autoRedact: true, logQueryParams: true, transports: [transport], useTransportsOnly: true } })` with a `GET /ok` route, handle `new Request('http://localhost/ok?token=sk_live_abc&q=hello')`, flush the transport → the access record's `url.query` contains `token=redacted` and `q=hello` and the body does not contain `sk_live_abc`. Then the same without `logQueryParams` → no `url.query` key at all.
5. `does not overwrite a key the record already has`: meta `{ http: { request: { method: 'CUSTOM' } }, request: { method: 'GET', url: 'http://x/a' }, url: { path: '/mine' } }` → exactly one attribute with key `http.request.method` (value `CUSTOM`) and exactly one `url.path` (value `/mine`); `url.scheme` is added.
6. `adds the exception attributes to an error line`: `transport.log('ERROR', 'kaboom', { error: { message: 'kaboom', name: 'TypeError', stack: 'TypeError: kaboom\n    at x' }, status: 500 })` → `exception.type` `TypeError`, `exception.message` `kaboom`, `exception.stacktrace` the stack string, `http.response.status_code` `{ intValue: '500' }`; the `error.*` keys are still there.
7. `adds the gen_ai attributes to a line with AI usage`: meta `{ context: { ai: { finishReason: 'stop', inputTokens: 1200, model: 'claude-sonnet', outputTokens: 400, provider: 'anthropic.messages' } } }` → `gen_ai.request.model` `{ stringValue: 'claude-sonnet' }`, `gen_ai.provider.name` `{ stringValue: 'anthropic.messages' }`, `gen_ai.usage.input_tokens` `{ intValue: '1200' }`, `gen_ai.usage.output_tokens` `{ intValue: '400' }`, `gen_ai.response.finish_reasons` `{ arrayValue: { values: [{ stringValue: 'stop' }] } }`.
8. `skips a source that has the wrong type`: meta `{ status: '200', request: { method: 'GET', url: 'not a url' }, context: { ai: { inputTokens: 12.5 } } }` → no `http.response.status_code`, no `url.path`/`url.scheme`/`url.query`, no `gen_ai.usage.input_tokens`; `http.request.method` is added.
9. `a line with none of the source keys gets no new attribute`: `transport.log('INFO', 'hi', { user: 'a' })` with the option on → attribute keys equal `['user']`.
10. `rejects a value that is not a boolean`: `createOtlpTransport({ endpoint, semanticConventions: 'yes' } as never)` throws `[logixlysia] OTLP transport: semanticConventions must be true or false, got string`; `null` → `… got null`.

In `__tests__/adapters/hyperdx.test.ts`, add:

11. `semanticConventions adds the convention attributes`: `createHyperDXTransport({ apiKey: 'hdx-key', semanticConventions: true })`, the access-line meta of test 2 → `http.request.method`, `url.path`, `http.response.status_code` present.
12. `the body is unchanged without semanticConventions`: same meta and `{ time: new Date(0) }` with the option omitted and `false` → identical bodies, no `http.request.method` key.
13. `rejects a non-boolean semanticConventions`: `… semanticConventions: 1 …` throws `[logixlysia] HyperDX transport: semanticConventions must be true or false, got number`.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/otlp.test.ts __tests__/adapters/hyperdx.test.ts` → tests 1, 9 and 12 pass already (they pin today's body); 2-8, 10, 11, 13 fail. `bun run typecheck` reports the unknown `semanticConventions` property only where the tests do not cast with `as never`.

### Step 2: Implement in the core

In `src/adapters/otlp-core.ts`:

1. Add `arrayValue?: { values: OtlpAnyValue[] }` to `OtlpAnyValue`.
2. Add `semanticConventions?: boolean` to `OtlpCoreInput`.
3. Add a function that takes the final flattened record (the value `recordAttributes(entry)` returns) and returns the extra attributes as `{ key: string; value: OtlpAnyValue }[]`, in the order of the table in "Current state", each one only when its target key is **not** already a key of the record and its source has the required type. Target shape:

   ```ts
   type OtlpAttribute = { key: string; value: OtlpAnyValue }

   const SEMCONV_STRINGS: readonly [source: string, target: string][] = [
     ['request.method', 'http.request.method'],
     ['error.name', 'exception.type'],
     ['error.message', 'exception.message'],
     ['error.stack', 'exception.stacktrace'],
     ['context.ai.model', 'gen_ai.request.model'],
     ['context.ai.provider', 'gen_ai.provider.name']
   ]
   const SEMCONV_INTEGERS: readonly [source: string, target: string][] = [
     ['status', 'http.response.status_code'],
     ['context.ai.inputTokens', 'gen_ai.usage.input_tokens'],
     ['context.ai.outputTokens', 'gen_ai.usage.output_tokens']
   ]
   ```

   - strings: `typeof flat[source] === 'string'` → `{ stringValue }`.
   - integers: `Number.isSafeInteger(flat[source])` → `{ intValue: String(value) }`.
   - URL: when `flat['request.url']` is a string and `tryParseUrl` (import it from `./shared`) parses it: `url.path` = `pathname`, `url.scheme` = `protocol` without the trailing `:`, `url.query` = `search` without the leading `?`, only when that is not empty.
   - finish reason: `flat['context.ai.finishReason']` a string → `gen_ai.response.finish_reasons` = `{ arrayValue: { values: [{ stringValue }] } }`.
   - Use `Object.hasOwn(flat, target)` for "already present".
   - The exact order of the appended attributes is not part of the contract; keep the table's order so the output is stable.

4. In `createOtlpCore`: check the option once, at creation, before anything else:

   ```ts
   const { semanticConventions } = input
   if (
     semanticConventions !== undefined &&
     typeof semanticConventions !== 'boolean'
   ) {
     throw transportError(
       input.name,
       `semanticConventions must be true or false, got ${semanticConventions === null ? 'null' : typeof semanticConventions}`
     )
   }
   ```

   (import `transportError` from `./shared`). In `body`, when `semanticConventions === true`, the record's `attributes` are `[...toOtlpAttributes(flat), ...semconvAttributes(flat)]` with `flat = recordAttributes(entry)`; otherwise exactly the current expression `toOtlpAttributes(recordAttributes(entry))`. Do not change anything else in `body`.

**Verify**: `bun run typecheck` → exit 0 apart from the test files (the option is not on the public types yet).

### Step 3: Expose the option on both transports

- `src/otlp.ts`: add to `OtlpTransportOptions`, in alphabetical position:

  ```ts
  /**
   * Also send OpenTelemetry semantic-convention attributes next to the
   * usual ones: `http.request.method`, `url.path`, `url.scheme`,
   * `url.query`, `http.response.status_code`, `exception.*` and `gen_ai.*`.
   * Nothing is renamed. The `gen_ai.*` names are still in development
   * upstream and may change.
   * @default false
   */
  semanticConventions?: boolean
  ```

  and pass `semanticConventions: options.semanticConventions` to `createOtlpCore`.

- `src/hyperdx.ts`: the same field and JSDoc on `HyperDXTransportOptions`, passed the same way.
- Do not pass it from `src/posthog.ts`.

**Verify**:

- `cd packages/logixlysia && bun test __tests__/adapters` → all pass, including `posthog.test.ts` unchanged.
- `bun run typecheck` → exit 0.
- `git diff --quiet origin/main -- packages/logixlysia/src/posthog.ts packages/logixlysia/__tests__/adapters/posthog.test.ts; echo $?` → `0`.
- `cd packages/logixlysia && bun run build && bun test __tests__/api` → all pass. Runtime export names do not change, so `surface.test.ts.snap` must not change. If another API snapshot of type export names from `dist/*.d.ts` exists (another plan may add one), run `bun test --update-snapshots __tests__/api` and confirm with `git diff -- packages/logixlysia/__tests__/api` that nothing changed or only names you added appear; any other name is a STOP condition.

### Step 4: Changeset, then commit

Create `.changeset/otlp-semantic-conventions.md`:

```md
---
'logixlysia': minor
---

The OTLP and HyperDX transports take `semanticConventions: true` to also send OpenTelemetry semantic-convention attributes, such as `http.request.method`, `url.path`, `http.response.status_code`, `exception.type` and `gen_ai.usage.input_tokens`, next to the usual ones, so a backend's HTTP, error and LLM views fill in. Nothing is renamed, and without the option the records are sent exactly as before.
```

Run `bun run format`, then commit the source, the two test files and the changeset as `feat(otlp): add semantic convention attributes behind an option`.

**Verify**: `bun run lint` → exit 0.

### Step 5: Docs

1. `apps/docs/content/adapters/otlp.mdx`: add a row to the options table (after line 69): ``| `semanticConventions` | `boolean` | `false` | Also send OpenTelemetry semantic-convention attributes; see [Semantic conventions](#semantic-conventions) |``. Add a section `## Semantic conventions` after "## Payload" (before "## Vendor Examples") with a short compiled example (`createOtlpTransport({ semanticConventions: true })`), the mapping table from "Current state" (target, source, stability), and these sentences: the attributes are added next to the usual ones and nothing is renamed; a key the record already has is never overwritten; `url.*` come from the record's `request.url`, so `url.query` appears only with [`logQueryParams`](/docs/configuration) and is the redacted query when `autoRedact` is on; `http.response.status_code` and the token counts are sent as integers; the `gen_ai.*` names are in development in the OpenTelemetry GenAI conventions and may be renamed upstream; `context.ai` holds the request's totals and the last call's model, provider and finish reason, while the conventions describe one model call; `gen_ai.provider.name` is the AI SDK's provider string, such as `openai.chat`, which may differ from the conventions' well-known values.
2. `apps/docs/content/adapters/hyperdx.mdx`: the same options row (after line 61) and, at the end of "## Payload" (line 77), one paragraph: `semanticConventions: true` adds the same attributes as the OTLP adapter, linking to `/docs/adapters/otlp#semantic-conventions`.
3. `skills/logixlysia/SKILL.md` section 7, after the destinations list (line 205): one or two sentences that `createOtlpTransport` and `createHyperDXTransport` take `semanticConventions: true` to add OpenTelemetry convention names (`http.request.method`, `http.response.status_code`, `exception.*`, `gen_ai.*`) next to the usual attributes, nothing renamed, the `gen_ai.*` names still in development upstream.
4. Migration page `apps/docs/content/migration-from-*.mdx`, the OTLP row of the drains table (line 131): extend the right cell with: the drain's `semanticConventions` option maps to the option of the same name; Logixlysia adds the convention names next to its own attributes and does not add a `deployment.environment.name` resource attribute (pass it in `resourceAttributes`). Keep the row on one line.

**Verify**: `cd apps/docs && bun run typecheck` → exit 0. Commit as `docs(otlp): document the semanticConventions option`.

### Last step: full checks

Run `bun run format`, then `bun run check`. It exits 0 with 0 failing tests. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: clean.

## Test plan

- `__tests__/adapters/otlp.test.ts`: 10 new tests (Step 1, 1-10).
- `__tests__/adapters/hyperdx.test.ts`: 3 new tests (Step 1, 11-13).
- Unchanged and passing: every existing test in `otlp.test.ts`, `hyperdx.test.ts` and `posthog.test.ts`.
- Structural pattern: `otlp.test.ts:314-338` for reading attributes by key, `sentResource` at `otlp.test.ts:38-56` for a helper.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `.changeset/otlp-semantic-conventions.md` exists and contains `'logixlysia': minor`
- [ ] `git diff origin/main...HEAD --stat -- packages/logixlysia/src` lists only `src/adapters/otlp-core.ts`, `src/otlp.ts`, `src/hyperdx.ts`
- [ ] `git diff origin/main...HEAD -- packages/logixlysia/__tests__/adapters/posthog.test.ts` is empty
- [ ] `grep -c "semanticConventions" packages/logixlysia/src/posthog.ts` prints `0`
- [ ] `git diff origin/main...HEAD -- packages/logixlysia/__tests__/adapters/otlp.test.ts packages/logixlysia/__tests__/adapters/hyperdx.test.ts | grep '^-' | grep -vc '^---'` prints `0` (tests were only added)
- [ ] `bun run check` exits 0
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD -- . ':(exclude)apps/docs/content/comparison.mdx' ':(exclude)apps/docs/content/migration-from-*.mdx' | grep -ic "$NAME"` prints `0`
- [ ] `git log --format=%B origin/main..HEAD` contains no `Co-Authored-By`, `Signed-off-by` or `Generated with`, and no mention of plans or plan numbers
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- `src/adapters/otlp-core.ts` does not match the excerpts (in particular `recordAttributes` or `body` look different), or a fourth caller of `createOtlpCore` exists.
- Test 1 or 12 fails after your change: the default body is no longer byte-identical. Do not adjust the test.
- Test 4 shows a raw secret from the query string in the body, or shows `url.query` without `logQueryParams`. That means `request.url` is not the redacted value this plan relies on; report what the record carried.
- An existing test in `otlp.test.ts`, `hyperdx.test.ts` or `posthog.test.ts` fails, or would need its assertion changed.
- An OTLP collector schema or a test rejects `arrayValue` (it is part of OTLP's `AnyValue`; if something here says otherwise, report it rather than sending a joined string).
- An API snapshot diff shows a name you did not add.
- A step's verification fails twice after a reasonable fix attempt, or the change seems to need a file outside the in-scope list.

## Maintenance notes

- The `gen_ai.*` names are in development and live in `open-telemetry/semantic-conventions-genai` now; re-check them when that repository marks them stable or renames one, and update the table in `otlp-core.ts` and the OTLP page together.
- The mapping reads the flattened record, so a change to the record's own field names (`request.url`, `status`, `error.*`, `context.ai.*`) silently drops the matching convention attribute. Test 2, 6 and 7 catch that.
- Not added, deliberately: `http.route` (the record has no route template), `gen_ai.operation.name` (the middleware does not know whether a call was chat or completion), `deployment.environment.name` on the resource.
- Reviewer: run test 1 against `origin/main` mentally or for real; the option-off path must be the old expression unchanged, not the new function with an empty result.
