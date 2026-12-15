# Plan 316: The OTLP adapter can gzip its requests, from an option or the standard environment variables

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- packages/logixlysia/src/otlp.ts packages/logixlysia/src/adapters/otlp-core.ts packages/logixlysia/src/adapters/shared.ts packages/logixlysia/__tests__/adapters/otlp.test.ts packages/logixlysia/__tests__/adapters/helpers.ts apps/docs/content/adapters/otlp.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW (opt-in; nothing changes unless the option or an env var says `gzip`)
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

The OTLP adapter reads the standard `OTEL_EXPORTER_OTLP_*` endpoint, header and resource variables, but not `OTEL_EXPORTER_OTLP_COMPRESSION` or `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION`. A deployment that sets `gzip` for its OpenTelemetry SDKs gets uncompressed JSON from Logixlysia, and a backend that bills by bytes ingested bills the full size. OTLP log batches are repetitive JSON and compress several times over.

This was deferred twice (`plans/README.md:448` and `:531`). Both times the obstacle was that `node:zlib` does not load in a CommonJS bundle (plan 149: such a bundle leaves `import.meta.url` undefined, so the `createRequire` the package uses for built-ins throws). `:448` already named the way out: the global `CompressionStream`, which needs no import at all. It was checked for this plan (see "Current state"): `CompressionStream('gzip')` exists and produces a gzip stream on Bun 1.3.14, Bun 1.4.4, Node 22.24.0 and Node 26.15.0, inside a CommonJS module too, and `fetch` sends the resulting `Uint8Array` with `Content-Encoding: gzip` on all of them.

After this plan, `createOtlpTransport({ compression: 'gzip' })`, or either env var set to `gzip`, gzips every request body and sends `Content-Encoding: gzip`. Protobuf (`OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`) stays out of scope.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**Runtime check, done at `612274d5`** with this script (`gz.mjs`, run outside the repo):

```js
const body = JSON.stringify({ resourceLogs: [{ hello: 'x'.repeat(1000) }] })
const compressed = new Uint8Array(
  await new Response(
    new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))
  ).arrayBuffer()
)
const back = await new Response(
  new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
).text()
console.log(
  typeof CompressionStream,
  compressed.length,
  body.length,
  back === body,
  compressed[0].toString(16),
  compressed[1].toString(16)
)
```

Output on Bun 1.3.14 and 1.4.4: `function 60 1031 true 1f 8b`; Node 22.24.0 and 26.15.0: `function 59 1031 true 1f 8b`. A POST of those bytes with `Content-Encoding: gzip` to a local `node:http` server arrived with the header and 60 (59) bytes starting `1f` on all four. The same call inside a `.cjs` file on Node 22 worked. A prototype of Steps 2-3 passed `__tests__/adapters` (552 pass, 0 fail) and typecheck.

**The adapter**, `src/otlp.ts` (126 lines). Options interface `:29-67` (`endpoint`, `headers`, `resourceAttributes`, `semanticConventions`, `serviceName`); env reading and the core call:

```ts
// src/otlp.ts:96-124
export const createOtlpTransport = (
  options: OtlpTransportOptions = {}
): AdapterTransport => {
  const headersEnv =
    envString('OTEL_EXPORTER_OTLP_LOGS_HEADERS') ??
    envString('OTEL_EXPORTER_OTLP_HEADERS')
  const envHeaders = headersEnv ? parseKeyValueList(headersEnv) : {}
  // ... OTEL_RESOURCE_ATTRIBUTES parsing (:103-108)
  return createOtlpCore({
    headers: mergeHeaders(envHeaders, options.headers ?? {}),
    name: 'OTLP',
    options,
    resourceAttributes: { ...envAttributes, ...options.resourceAttributes },
    semanticConventions: options.semanticConventions,
    serviceName: /* ... */,
    url: resolveLogsUrl(options.endpoint)
  })
}
```

**The shared OTLP core**, `src/adapters/otlp-core.ts`, is also used by `src/hyperdx.ts:64` and `src/posthog.ts:191`. Its input (`:177-186`) and its transport call (`:252-262`):

```ts
// src/adapters/otlp-core.ts:177-186
export interface OtlpCoreInput {
  attributes?: (entry: LogEntry) => Record<string, FlatValue>
  headers: Record<string, string>
  name: string
  options: BatchTransportOptions
  resourceAttributes: Record<string, string>
  semanticConventions?: boolean
  serviceName: string
  url: string
}

// src/adapters/otlp-core.ts:252-262
return createHttpTransport({
  body,
  headers: mergeHeaders({ 'Content-Type': 'application/json' }, input.headers),
  name: input.name,
  options: input.options,
  rejected: rejectedLogRecords,
  url: input.url
})
```

`createHttpTransport(input)` is exactly `createAdapterTransport(input)` (`src/adapters/shared.ts:1637-1639`). `createAdapterTransport(input, backend = {})` (`:1481-1490`) takes a second, internal argument for backend quirks, today `{ failureStatus?, partial? }`; `src/loki.ts:190` uses it. That argument is the place for compression: it is not part of the public `HttpTransportInput` that `logixlysia/http` exports (`src/http.ts`).

**The send path**, `src/adapters/shared.ts`:

```ts
// :291-293
export interface PostWithRetryInput {
  body: string
  headers: Record<string, string>

// :1491-1496 (inside createAdapterTransport)
  const headers =
    authorization === undefined || hasAuthorizationHeader(input.headers)
      ? input.headers
      : { ...input.headers, authorization }
  assertSendableHeaders(input.name, headers)

// :1596-1614
    send: (entries, { signal, sleep }) =>
      postSplittingOn413(
        entries,
        part =>
          postWithRetry({
            body: input.body(part),
            // ...
          }),
        false
      )
```

`postWithRetry` passes `input.body` straight to `fetch` (`:533-540`) and reuses it on every retry, so a body compressed once per part is compressed once, not once per attempt. A `body` that throws fails the request as `send-failed` (`:1416-1421`); a rejected gzip promise takes the same path.

**The fetch stub**, `__tests__/adapters/helpers.ts:21-38`, records `body: typeof init?.body === 'string' ? init.body : ''`, so a `Uint8Array` body is recorded as `''` today. Step 1 adds a field for it.

**Tests to model after**, `__tests__/adapters/otlp.test.ts`: `CLEAR_ENV` (`:10-17`) lists every env var the adapter reads, and `sentResource` (`:41-59`) shows the stub-and-flush pattern.

**The docs page**, `apps/docs/content/adapters/otlp.mdx`: env table `:42-49`, options table `:64-70`.

**OpenTelemetry's rule** for these variables (exporter configuration spec): values are `gzip` or `none`; the signal-specific `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION` wins over `OTEL_EXPORTER_OTLP_COMPRESSION`. The adapter already follows the same precedence for headers (`:99-101`).

Repo conventions that apply here:

- CI pins Bun 1.3.14; the package promises Node `>=22`; a CI job serves requests on Node 22 (`.github/workflows/validate.yml`, job `node`).
- `__tests__/api/import-cost.test.ts` checks that importing the plugin under Node loads no `zlib` beyond Elysia. `CompressionStream` is used only when a request is sent with compression on, so that test must keep passing.
- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`. Do not name it anywhere else: code, comments, tests, commits, the changeset, docs, PR text.

## Design

- `OtlpTransportOptions.compression?: 'gzip' | 'none'`. Resolved as: the option, else `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION`, else `OTEL_EXPORTER_OTLP_COMPRESSION`, else `'none'`. An env value is trimmed and lower-cased before the check; the option is checked as given.
- Any other value throws when the transport is created, as the other options do: option → `transportError('OTLP', \`compression must be 'gzip' or 'none', got ${String(value)}\`)`; env → the same message naming the variable, for example `OTEL_EXPORTER_OTLP_COMPRESSION must be 'gzip' or 'none', got 'br'`.
- `OtlpCoreInput.compression?: 'gzip' | 'none'`; `createOtlpCore` calls `createAdapterTransport(httpInput, { compression: input.compression })` instead of `createHttpTransport(httpInput)`. HyperDX and PostHog pass nothing, so they are unchanged.
- In `createAdapterTransport`, `backend.compression === 'gzip'` means: every header named `content-encoding` (any case) is replaced by one `Content-Encoding: gzip`, and each part's body is `await gzip(input.body(part))`. `PostWithRetryInput.body` widens to `string | Uint8Array<ArrayBuffer>`.
- The gzip helper, module level in `shared.ts`:

  ```ts
  // The global CompressionStream, not node:zlib, which cannot be loaded in a
  // CommonJS bundle.
  const gzip = async (text: string): Promise<Uint8Array<ArrayBuffer>> =>
    new Uint8Array(
      await new Response(
        new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
      ).arrayBuffer()
    )
  ```

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Focused tests | `cd packages/logixlysia && bun test __tests__/adapters/otlp.test.ts` | all pass |
| Adapter suites | `cd packages/logixlysia && bun test __tests__/adapters` | 0 fail |
| Import cost | `cd packages/logixlysia && bun run build && bun test __tests__/api/import-cost.test.ts` | 1 pass |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` (repo root) | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/otlp.ts`
- `packages/logixlysia/src/adapters/otlp-core.ts`
- `packages/logixlysia/src/adapters/shared.ts` (the `gzip` helper, `PostWithRetryInput.body`, `createAdapterTransport`'s `backend` argument, its headers and its `send`)
- `packages/logixlysia/__tests__/adapters/otlp.test.ts`
- `packages/logixlysia/__tests__/adapters/helpers.ts` (record a binary body)
- `apps/docs/content/adapters/otlp.mdx`
- `.changeset/otlp-gzip.md` (create)

**Out of scope** (do NOT touch):

- `OTEL_EXPORTER_OTLP_PROTOCOL` and protobuf: it needs an encoder of its own and a decode round-trip test against a collector; a separate plan.
- Compression for HyperDX, PostHog, Datadog or any other adapter: each backend's support for `Content-Encoding: gzip` has to be checked first.
- A public `compression` field on `HttpTransportInput` (`logixlysia/http`): the public API stays as it is.
- `node:zlib`, `process.getBuiltinModule`, and the file sink's own gzip (`src/output/rotation-manager.ts`).
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p20b-316-otlp-gzip` from `origin/main`.
- Atomic Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `feat(adapters): send buffered entries before a script exits`.
- NO attribution of any kind: no `Co-Authored-By`, no "Generated with", no mention of AI, agents, plans or plan numbers, in commits or PR text.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config. The failing tests go in the same commit as the change.
- Do not push and do not open a pull request unless your dispatcher tells you to. If you open one, open it ready for review with a `type(scope): subject` title.

## Steps

### Step 1: Write the failing tests

1. In `__tests__/adapters/helpers.ts`, add `bytes?: Uint8Array` to `FetchCall` and set it in the stub: `bytes: init?.body instanceof Uint8Array ? init.body : undefined`. Leave `body` as it is.
2. In `__tests__/adapters/otlp.test.ts`, add `OTEL_EXPORTER_OTLP_COMPRESSION: undefined` and `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: undefined` to `CLEAR_ENV`, a helper `gunzip = (bytes: Uint8Array) => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()`, and a `describe('compression', ...)` block:
   1. `compression: 'gzip' sends a gzipped body with Content-Encoding` — `stubEnv(CLEAR_ENV)`, `createOtlpTransport({ endpoint: 'http://collector:4318', compression: 'gzip' })`, log one line, flush. Expect `calls[0].headers['content-encoding']` to be `'gzip'`, `calls[0].bytes` defined with `bytes[0] === 0x1f && bytes[1] === 0x8b`, and `JSON.parse(await gunzip(bytes))` to equal the payload the same transport sends without compression (build it with a second transport and `JSON.parse(calls[0].body)`, then compare after dropping `timeUnixNano`, or log with a fixed `details.time`).
   2. `OTEL_EXPORTER_OTLP_COMPRESSION=gzip turns it on` — env only, no option. Expect the header and a gzip body.
   3. `the logs variable wins over the generic one` — `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: 'none'`, `OTEL_EXPORTER_OTLP_COMPRESSION: 'gzip'`. Expect no `content-encoding` header and a string body.
   4. `the option wins over the environment` — env `gzip`, option `'none'`. Expect no header.
   5. `an env value is read case-insensitively` — `OTEL_EXPORTER_OTLP_COMPRESSION: ' GZIP '`. Expect gzip.
   6. `an unknown option value throws at creation` — `compression: 'br' as never`. Expect the thrown message to contain `compression must be 'gzip' or 'none'`.
   7. `an unknown env value throws and names the variable` — `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: 'deflate'`. Expect the message to contain `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION`.
   8. `a header the caller set is replaced, not doubled` — option `headers: { 'content-encoding': 'identity' }` and `compression: 'gzip'`. Expect `headers['content-encoding']` to be exactly `'gzip'`.
   9. `default sends plain JSON` — no option, no env. Expect no header and `JSON.parse(calls[0].body)` to work (this one passes today).
   10. `a retried request sends the same compressed bytes` — `stubFetch([{ status: 503 }, { status: 200 }])`, `retries: 1`, `compression: 'gzip'`. Expect two calls whose `bytes` are equal (`Buffer.from(a).equals(Buffer.from(b))`).

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/otlp.test.ts` → tests 1, 2, 5, 6, 7, 8 and 10 fail on today's source (no header, no bytes, no throw); 3, 4 and 9 pass; every other test passes. Keep the failing names for the report.

### Step 2: Compress in the shared transport

In `src/adapters/shared.ts`:

1. `PostWithRetryInput.body: string | Uint8Array<ArrayBuffer>`.
2. Add the `gzip` helper from "Design" above `headersFrom` (`:1442`).
3. In `createAdapterTransport`, add to the `backend` parameter type, first in the object:

   ```ts
   /** Gzips each request body and sends `Content-Encoding: gzip`. */
   compression?: 'gzip' | 'none'
   ```

4. After the existing `headers` constant (`:1491-1494`), build the headers actually sent: when `backend.compression === 'gzip'`, drop every key whose lower case is `content-encoding` and add `'Content-Encoding': 'gzip'`. Pass that object to `assertSendableHeaders` and to `postWithRetry`.
5. In `send`, make the part callback `async part => postWithRetry({ body: gzipped ? await gzip(input.body(part)) : input.body(part), ... })`.

**Verify**: `bun run typecheck` → exit 0. `cd packages/logixlysia && bun test __tests__/adapters` → the only failures are the new OTLP tests.

### Step 3: Read the option and the environment in the OTLP adapter

1. `src/adapters/otlp-core.ts`: add `compression?: 'gzip' | 'none'` to `OtlpCoreInput`; import `createAdapterTransport` in place of `createHttpTransport` (check no other use of `createHttpTransport` remains in the file) and call `createAdapterTransport({ body, headers: ..., name, options, rejected, url }, { compression: input.compression })`.
2. `src/otlp.ts`: add to `OtlpTransportOptions` as its first property (the properties are in alphabetical order):

   ```ts
   /**
    * `gzip` compresses each request body and sends `Content-Encoding: gzip`.
    * Falls back to `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION`, then
    * `OTEL_EXPORTER_OTLP_COMPRESSION`.
    * @default 'none'
    */
   compression?: 'gzip' | 'none'
   ```

   Add a `resolveCompression(option)` next to `resolveLogsUrl` that implements the Design rules (the option first, then the two env vars through `envString`, trimmed and lower-cased; throw `transportError('OTLP', ...)` for anything else), and pass `compression: resolveCompression(options.compression)` to `createOtlpCore`. Read the variables in `createOtlpTransport`, so a bad value throws at creation.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/otlp.test.ts` → 0 fail. `cd packages/logixlysia && bun test __tests__/adapters` → 0 fail (HyperDX and PostHog unchanged). `cd packages/logixlysia && bun run build && bun test __tests__/api` → 0 fail (import cost, declarations and surface snapshots unchanged: no export was added).

Commit: `feat(otlp): gzip requests when compression or OTEL_EXPORTER_OTLP_COMPRESSION asks for it`. Body: the adapter ignored the standard compression variables; it now gzips with the global `CompressionStream`, which loads in a CommonJS bundle where `node:zlib` cannot; protobuf is still not supported.

### Step 4: Check Node by hand

Build, then run this file with Node 22 or later (write it outside the repository, for example `/tmp/otlp-gzip.mjs`; do not commit it):

```js
import http from 'node:http'
import { gunzipSync } from 'node:zlib'
const { createOtlpTransport } = await import(`${process.argv[2]}/otlp.js`)
let seen
const server = http.createServer((req, res) => {
  const chunks = []
  req.on('data', chunk => chunks.push(chunk))
  req.on('end', () => {
    seen = {
      encoding: req.headers['content-encoding'],
      json: JSON.parse(gunzipSync(Buffer.concat(chunks)).toString())
    }
    res.end('{}')
  })
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const transport = createOtlpTransport({
  endpoint: `http://127.0.0.1:${server.address().port}`,
  compression: 'gzip'
})
transport.log('INFO', 'hello', {})
await transport.flush()
console.log(
  seen.encoding,
  seen.json.resourceLogs[0].scopeLogs[0].logRecords[0].body.stringValue
)
server.close()
```

**Verify**: `cd packages/logixlysia && bun run build && cd ../.. && node /tmp/otlp-gzip.mjs "$PWD/packages/logixlysia/dist"` → prints `gzip hello`. If `node --version` is below 22, find a Node 22+ first; if it still fails, STOP.

### Step 5: Docs and changeset

- `apps/docs/content/adapters/otlp.mdx`, env table (`:42-49`): add two rows after `OTEL_EXPORTER_OTLP_LOGS_HEADERS`:
  - `` `OTEL_EXPORTER_OTLP_COMPRESSION` `` | No | `gzip` compresses each request body; `none` (the default) sends plain JSON. Used only when `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION` is unset
  - `` `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION` `` | No | Signal-specific compression, `gzip` or `none`; wins over `OTEL_EXPORTER_OTLP_COMPRESSION`
- Options table (`:64-70`): add `` `compression` `` | `` `'gzip' \| 'none'` `` | `'none'` | Gzips each request body and sends `Content-Encoding: gzip`; falls back to the two variables above. Any other value throws when the transport is created.
- Under the options table, one sentence: "Only the JSON encoding (`http/json`) is supported; `OTEL_EXPORTER_OTLP_PROTOCOL` is not read."
- Create `.changeset/otlp-gzip.md`:

  ```md
  ---
  'logixlysia': minor
  ---

  The OTLP adapter can gzip its requests. Pass `compression: 'gzip'`, or set `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION` or `OTEL_EXPORTER_OTLP_COMPRESSION` to `gzip`, and each request body is compressed and sent with `Content-Encoding: gzip`. It works in a CommonJS bundle too. Any other value than `gzip` or `none` throws when the transport is created.
  ```

**Verify**: `bun run lint` → exit 0. `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main -- . ':!apps/docs/content/comparison.mdx' ':!apps/docs/content/migration-from-*.mdx' | grep -i "$NAME"` → prints nothing.

Commit: `docs(otlp): document the compression option and variables` (or fold the changeset into the first commit if `bun run lint` asks for it there).

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Ten tests in `__tests__/adapters/otlp.test.ts` (Step 1); seven fail on `612274d5`'s source and pass after Step 3. Prove it by running the focused file after Step 1 and before Step 2, and listing the failing names in the report.
- `__tests__/adapters` as a whole proves HyperDX, PostHog and the generic HTTP transport are unchanged.
- Step 4 proves the built package on Node with a real server and `node:zlib` decoding on the receiving side.
- The import-cost test proves no `zlib` is loaded at import.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "new CompressionStream('gzip')" packages/logixlysia/src/adapters/shared.ts` prints one line
- [ ] `grep -rn "node:zlib" packages/logixlysia/src/adapters packages/logixlysia/src/otlp.ts` prints nothing
- [ ] `cd packages/logixlysia && bun test __tests__/adapters` reports 0 fail, including the ten new tests
- [ ] Step 4 printed `gzip hello`
- [ ] `.changeset/otlp-gzip.md` exists with `'logixlysia': minor`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- `CompressionStream` is undefined on the Bun you run (`bun -e "console.log(typeof CompressionStream)"`); report the Bun version.
- `__tests__/api/import-cost.test.ts` fails: something now loads `zlib` at import.
- A test in `__tests__/api` reports a changed declarations or surface snapshot: an export was added that this plan did not ask for.
- The change seems to need `HttpTransportInput` (public) to grow a field.

## Maintenance notes

- Compression lives in `createAdapterTransport`'s internal `backend` argument, so another adapter can opt in with one line once its backend is known to accept `Content-Encoding: gzip`. Datadog's page says it does (https://docs.datadoghq.com/api/latest/logs/send-logs: "Add the `Content-Encoding: gzip` header to the request when sending compressed logs"); that is the natural next one.
- A 413 split compresses each half again; a retry reuses the bytes.
- The 413 threshold of a backend is usually on the compressed size, so gzip also makes 413 splits rarer.
- A reviewer should check that HyperDX and PostHog do not read the `OTEL_EXPORTER_OTLP_*COMPRESSION` variables, and that a user `content-encoding` header cannot end up next to the added one.
- Deferred: `http/protobuf`, still rejected for size (`plans/README.md:540`).
