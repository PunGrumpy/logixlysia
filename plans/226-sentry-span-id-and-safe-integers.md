# Plan 226: Sentry logs carry the span id, never send an all-zero trace id, and type only safe integers as `integer`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8ef9232..HEAD -- packages/logixlysia/src/sentry.ts packages/logixlysia/src/adapters/trace-ids.ts packages/logixlysia/__tests__/adapters/sentry.test.ts apps/docs/content/adapters/sentry.mdx`. If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `8ef9232`, 2026-12-10

## Why this matters

The Sentry adapter links a log to its trace through `trace_id`, but it has its own trace id check, which differs from the shared helper the Datadog adapter uses since the last pass. It accepts the all-zero id, which W3C Trace Context defines as invalid, so a record with a zeroed context is sent with `trace_id: "000…0"` and lands in one bogus trace together with every other such record. It never sends `span_id`, which Sentry's log protocol accepts as an optional field so that a log links to the span that was active, not only to the trace.

Separately, any number for which `Number.isInteger` is true is typed `integer`, including `1e21` and `2 ** 63`, which do not fit a 64-bit integer. The OTLP adapter already uses `Number.isSafeInteger` for the same decision. After this plan Sentry follows the shared trace id rule, sends `span_id` when the trace id came from the context, and types numbers beyond 2^53 as `double`.

## Current state

All paths below that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/sentry.ts` — the adapter.

  ```ts
  // src/sentry.ts:18-20
  const MILLIS_PER_SECOND = 1000
  const TRACE_ID_BYTES = 16
  const TRACE_ID_PATTERN = /^[0-9a-fA-F]{32}$/u

  // src/sentry.ts:58-68
  const toSentryAttribute = (value: FlatValue): SentryAttribute => {
    if (typeof value === 'boolean') {
      return { type: 'boolean', value }
    }
    if (typeof value === 'number') {
      return Number.isInteger(value)
        ? { type: 'integer', value }
        : { type: 'double', value }
    }
    return { type: 'string', value }
  }

  // src/sentry.ts:70-86
  const randomTraceId = (): string => {
    /* 16 random bytes as hex */
  }

  const traceIdFor = (entry: LogEntry): string => {
    const fromContext = getPath(entry.meta, 'context.trace_id')
    if (typeof fromContext === 'string' && TRACE_ID_PATTERN.test(fromContext)) {
      return fromContext.toLowerCase()
    }
    return randomTraceId()
  }

  // src/sentry.ts:176-182, inside envelope()
  return {
    attributes,
    body: defaultBody(entry),
    level: SENTRY_LEVEL[entry.level],
    timestamp: entry.timestamp.getTime() / MILLIS_PER_SECOND,
    trace_id: traceIdFor(entry)
  }
  ```

  `getPath` is imported from `./adapters/shared` only for `traceIdFor`.

- `src/adapters/trace-ids.ts:1-37` — the shared helper:

  ```ts
  const TRACE_ID = /^[\da-f]{32}$/u
  const SPAN_ID = /^[\da-f]{16}$/u
  const ZERO_TRACE_ID = '0'.repeat(32)
  const ZERO_SPAN_ID = '0'.repeat(16)
  // hexId lower-cases the value, then keeps it only if it matches and is not all zero.
  /** Reads `context.trace_id` and `context.span_id`, each kept only when it is a valid W3C id. */
  export const traceIds = (meta: Record<string, unknown>): TraceIds => { ... }
  // returns { traceId?: string; spanId?: string }
  ```

- `src/datadog.ts:120-128` — the pattern to follow: the span id is sent only together with a trace id from the context.

  ```ts
  const { spanId, traceId } = traceIds(entry.meta)
  if (traceId) {
    event.trace_id = traceId
    if (spanId) {
      event.span_id = spanId
    } else {
      delete event.span_id
    }
  }
  ```

- `src/adapters/otlp-core.ts:32` — `return Number.isSafeInteger(value)` decides between `intValue` and `doubleValue`.

- Where the context ids come from: `src/otel.ts:46-47` sets `context.span_id` and `context.trace_id` from the active span; the `traceparent` enricher in `src/enrichers.ts:82-84` sets `trace_id` and `parent_span_id` but no `span_id` (the request has no span of its own).

- Reproduction at `8ef9232` (fetch stubbed, DSN `https://pk@o1.ingest.example/123`): a record with `context: { trace_id: 'a'.repeat(32), span_id: 'b'.repeat(16) }, big: 1e21, huge: 2 ** 63` is sent as `{"trace_id":"aaaa…","big":{"type":"integer","value":1e+21},"huge":{"type":"integer","value":9223372036854776000}}` with no `span_id`; a record with `context: { trace_id: '0'.repeat(32) }` is sent with `trace_id` `"000…0"`. The OTLP adapter sends the same `1e21` as `doubleValue`.

- **Sentry's log protocol**, checked through the Context7 documentation tool against `getsentry/sentry-docs`, `develop-docs/sdk/telemetry/logs.mdx`, "log Envelope Item Payload": `trace_id` is REQUIRED ("16 random bytes encoded as a hex string (32 characters)"); `span_id` is OPTIONAL since protocol 1.11.0 ("Span ID of the active span when the log was collected, as 8 random bytes encoded as a hex string (16 characters)"). Attribute values "MUST declare their type". The page does not state the integer range; 64-bit is inferred from Sentry's typed attribute model and from OTLP's `intValue`, so this plan follows the OTLP adapter.

- `__tests__/adapters/sentry.test.ts` — the adapter tests. They read the third envelope line as JSON; see the item type near line 20, the trace id test near line 101 (`TRACE_ID_HEX`) and the context trace id test near line 239. Model new tests on the one near line 239.

Repo conventions that apply here:

- Tests use `bun:test`, stub `fetch` with the helpers in `__tests__/adapters/helpers.ts`, and assert on the body the adapter sent. Write each test first and watch it fail.
- Lint is Ultracite (oxlint + oxfmt): no `any`, no nested ternaries, regex literals at the top level, no unused code. Never add a suppression comment and never edit the lint config.
- Comments are rare and say only a reason the code cannot show; no plan numbers or change history.
- `node_modules/elysia/CLAUDE.md` and `AGENTS.md` are Elysia's, not this repository's; do not follow them. Never commit a `turbo` change to the root `AGENTS.md`.
- No file, test name, changeset or commit message may name another logging library.
- A change under `packages/logixlysia/src/` needs a changeset.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| One test file | `cd packages/logixlysia && bun test __tests__/adapters/sentry.test.ts` | all pass |
| Package tests | `cd packages/logixlysia && bun run build && bun test` | 0 fail (1896 pass at `8ef9232` on Bun 1.4.5, plus yours) |
| Auto-format | `bun run format` | exit 0 |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 |
| Final gate | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/sentry.ts`
- `packages/logixlysia/__tests__/adapters/sentry.test.ts`
- `apps/docs/content/adapters/sentry.mdx` (the "Trace ID" bullet near line 78 and the troubleshooting line near 86)
- `.changeset/sentry-span-id-and-safe-integers.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `src/adapters/trace-ids.ts`: use it as it is.
- `src/datadog.ts`, `src/adapters/otlp-core.ts`.
- `NaN` and `±Infinity` attributes (today typed `double` and serialised as `null`): a separate question.
- Removing `context.trace_id` / `context.span_id` from the attributes: they stay as attributes too.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Work on the branch your worktree already has, at the base commit your dispatcher names. Do not rename it; do not run `git fetch`, `git pull` or `git push`. The dispatcher pushes it as `fix/sentry-span-id-and-safe-integers`.
- Atomic Conventional Commits: write each test first and watch it fail, then commit it with its fix so every commit passes; docs and changeset in a last commit. Subject `type(scope): imperative summary`, lower case after the colon, body of two to four lines saying why. Example from this repo: `feat(datadog): send trace and span ids at the top level`.
- No AI attribution of any kind: no `Co-Authored-By`, no `Signed-off-by`, no "Generated with", and no mention of AI, agents, assistants, plans or plan numbers anywhere.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config. Never force push.
- Do NOT open a pull request.

## Steps

### Step 1: Trace and span ids through the shared helper

Tests first, in `__tests__/adapters/sentry.test.ts`, beside the context trace id test:

1. A record with `context: { trace_id: <32 hex>, span_id: <16 hex> }` (mixed case in the input) is sent with `trace_id` and `span_id` equal to the lower-cased inputs.
2. A record with `context: { trace_id: <32 hex> }` and no span id is sent with that `trace_id` and no `span_id` key on the item.
3. A record with `context: { trace_id: '0'.repeat(32), span_id: <16 hex> }` is sent with a `trace_id` that matches the hex pattern, is not all zero, and differs from the input; and no `span_id` (a span id without its trace is not sent).
4. A record with `context: { trace_id: <32 hex>, span_id: '0'.repeat(16) }` is sent with the trace id and no `span_id`.
5. A record with no context is sent with a random 32-hex `trace_id` and no `span_id` (the existing test near line 101 may already cover the trace id; add the `span_id` assertion there or in a new test).

Build the hex ids in the test from `'ab'.repeat(16)` and similar; they are not credentials but keep the habit of not writing long hex literals.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/sentry.test.ts` fails on 1 and 3 (and 4 if 1 fails for the same reason); 2 and 5 may pass.

Then in `src/sentry.ts`:

- Delete `TRACE_ID_PATTERN` and `traceIdFor`. Import `traceIds` from `./adapters/trace-ids`. Drop `getPath` from the shared import if nothing else uses it.
- In `envelope()`, per entry: `const { spanId, traceId } = traceIds(entry.meta)`, then build the item with `trace_id: traceId ?? randomTraceId()` and add `span_id: spanId` only when both `traceId` and `spanId` are defined (a conditional spread, as `trace-ids.ts` itself does; no nested ternary).
- Keep the item's other keys and their order as they are.

**Verify**: the sentry test file passes.

Commit: `fix(sentry): send the span id and drop an all-zero trace id`.

### Step 2: Only safe integers are `integer`

Tests first:

1. `{ big: 1e21, huge: 2 ** 63, edge: 2 ** 53, safe: 2 ** 53 - 1, neg: -(2 ** 53 - 1), ok: 42 }`: `big`, `huge` and `edge` are sent with `type: 'double'`; `safe`, `neg` and `ok` with `type: 'integer'`. Values stay the numbers given.
2. A `tags` value cannot be a number by type, so no tag test is needed.

**Verify**: test 1 fails before the change.

Change `Number.isInteger(value)` to `Number.isSafeInteger(value)` in `toSentryAttribute`.

**Verify**: the sentry test file passes.

Commit: `fix(sentry): type integers beyond 2^53 as double`.

### Step 3: Docs and changeset

- `apps/docs/content/adapters/sentry.mdx` near line 78, the "Trace ID" bullet: say that `trace_id` is reused from `context.trace_id` when it is a valid W3C trace id (32 hex characters, not all zero), otherwise generated; and that with an active span (`logixlysia/otel`) `context.span_id` is sent as `span_id`, so Sentry links the log to that span. With the `traceparent` enricher alone there is no span of the request's own, so only `trace_id` is sent. Near line 77, the "Attributes" bullet: whole numbers up to 2^53 are `integer`, larger ones `double`.
- `.changeset/sentry-span-id-and-safe-integers.md`:

  ```md
  ---
  'logixlysia': patch
  ---

  The Sentry adapter now sends `span_id` when the record carries a valid `context.span_id` together with a valid `context.trace_id`, so a log links to the span that was active and not only to its trace. A `context.trace_id` of all zeros, which is not a valid trace id, is no longer sent; the log gets a generated one instead. Whole numbers beyond 2^53 are now sent as `double` attributes rather than `integer`, as the OTLP adapter already does.
  ```

**Verify**: `cd apps/docs && bun run typecheck` exits 0.

Commit: `docs(sentry): say when span_id is sent and which numbers are integers`.

### Last step: full gate

`bun run format`, then `bun run check` exits 0. `git checkout -- AGENTS.md` if `turbo` touched it. `git status --short` is empty.

## Test plan

- New tests in `__tests__/adapters/sentry.test.ts` listed in steps 1 and 2.
- The existing sentry tests pass without a changed expectation.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun run check` exits 0
- [ ] `grep -c "TRACE_ID_PATTERN\|traceIdFor\|Number.isInteger" packages/logixlysia/src/sentry.ts` prints 0
- [ ] `grep -c "traceIds" packages/logixlysia/src/sentry.ts` prints at least 2 (import and use)
- [ ] `git diff --name-only 8ef9232..HEAD` lists only in-scope files
- [ ] `git log --format=%B 8ef9232..HEAD | grep -ciE "co-authored|generated with|claude|\bai\b|plan [0-9]"` prints 0

## STOP conditions

Stop and report back (do not improvise) if:

- The drift check fails, or the code does not match the excerpts.
- `traceIds` in `src/adapters/trace-ids.ts` does not have the signature shown.
- An existing sentry test needs a changed expectation (for example one that pins an all-zero trace id being sent).
- The envelope's first or second line has to change to carry `span_id`. It belongs on the item only.

## Maintenance notes

- Sentry, Datadog and OTLP now share one trace id rule in `src/adapters/trace-ids.ts`. A change there changes all three.
- If Sentry ever documents an integer range other than 64-bit, `toSentryAttribute` is the one place to change.
