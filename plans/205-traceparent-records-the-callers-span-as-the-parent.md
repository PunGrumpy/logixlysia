# Plan 205: `traceparentEnricher` records the caller's span as `parent_span_id`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/enrichers.ts packages/logixlysia/__tests__/enrichers packages/logixlysia/__tests__/adapters/otlp.test.ts apps/docs/content/features/enrichers.mdx apps/docs/content/adapters/otlp.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: MED
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

The W3C `traceparent` header is `version-trace_id-parent_id-flags`. Its third field is the span of the caller, not of the request being handled. `traceparentEnricher` writes that field to the request context as `span_id`, and the OTLP and HyperDX adapters promote `context.span_id` to the log record's own `spanId`. So in a service that has no tracing SDK, every log record claims to have been emitted inside the upstream service's span. A probe on `bada614` printed `incoming parent-id b7ad6b7169203331 -> OTLP record … spanId b7ad6b7169203331`. After this plan the enricher writes the caller's span as `parent_span_id`. The trace id still links the record to the trace; the record no longer claims a span it was not emitted in.

This changes a field name in output, so it ships as a minor version with a changeset that says so.

## Current state

`packages/logixlysia/src/enrichers.ts:44-85`:

```ts
 * Use `logixlysia/otel` instead when you already run the SDK and want the ids
 * of the *active span* rather than the ids the caller propagated.
 *
 * Adds `trace_id`, `span_id`, `trace_flags`, and `trace_sampled`.
 */
export const traceparentEnricher = (
  options: TraceparentEnricherOptions = {}
): Enricher => {
  ...
      const [, version, traceId, spanId, flags] = match
  ...
      const fields: Record<string, unknown> = {
        span_id: spanId,
        trace_flags: flags,
        trace_id: traceId,
        // `sampled` is the low bit of the flags byte, so an odd value is set.
        trace_sampled: Number.parseInt(flags, HEX_RADIX) % 2 === 1
      }
```

`packages/logixlysia/src/adapters/otlp-core.ts:78-91` (read only; it stays as it is):

```ts
const traceFields = (meta: Record<string, unknown>): OtlpTraceFields => {
  const traceId = hexId(
    getPath(meta, 'context.trace_id'),
    TRACE_ID,
    ZERO_TRACE_ID
  )
  const spanId = hexId(getPath(meta, 'context.span_id'), SPAN_ID, ZERO_SPAN_ID)
  const flags = traceFlags(getPath(meta, 'context.trace_flags'))
  return {
    ...(traceId && { traceId }),
    ...(spanId && { spanId }),
    ...(traceId && flags !== undefined && { flags })
  }
}
```

The `logixlysia/otel` enricher (`packages/logixlysia/src/otel.ts`) writes the active span's real `span_id`, and that keeps being promoted.

Docs that describe the fields: `apps/docs/content/features/enrichers.mdx` lines 24-33 (`// → trace_id, span_id, trace_flags, trace_sampled` and the paragraph after it), and `apps/docs/content/adapters/otlp.mdx:77` ("When the request context carries a valid `trace_id` and `span_id` … they are written to the log record's native `traceId` and `spanId` fields"). Find every mention with `grep -rn "span_id" apps/docs/content packages/logixlysia/README.md skills/logixlysia/SKILL.md`.

Tests: `packages/logixlysia/__tests__/enrichers/built-ins.test.ts` (the enricher's fields) and `packages/logixlysia/__tests__/adapters/otlp.test.ts` (promotion to `traceId` and `spanId`). Search for others with `grep -rln "span_id" packages/logixlysia/__tests__`.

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

- `packages/logixlysia/src/enrichers.ts`
- `packages/logixlysia/__tests__/enrichers/built-ins.test.ts` and any other test under `packages/logixlysia/__tests__` that asserts the traceparent enricher's `span_id`
- `packages/logixlysia/__tests__/adapters/otlp.test.ts` (one new case)
- `apps/docs/content/features/enrichers.mdx`
- `apps/docs/content/adapters/otlp.mdx`
- `apps/docs/content/adapters/hyperdx.mdx`, `packages/logixlysia/README.md`, `skills/logixlysia/SKILL.md`: only where a sentence says the traceparent enricher adds `span_id`
- `.changeset/traceparent-parent-span.md` (create)

**Out of scope** (do NOT touch):

- `packages/logixlysia/src/adapters/otlp-core.ts`, `packages/logixlysia/src/otel.ts` and the Sentry adapter.
- `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-evlog.mdx`.
- An option to keep the old field name. One behaviour, stated in the changeset.
- Generating a span id for the request. The library does not create spans.

## Git workflow

- You are already on branch `fix/traceparent-parent-span` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/traceparent-parent-span.md` with exactly this shape, the bump being `minor`:

  ```md
  ---
  'logixlysia': minor
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing tests

In `built-ins.test.ts`, change the traceparent expectations: for the header `00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01` the enricher returns `parent_span_id: 'b7ad6b7169203331'`, `trace_id`, `trace_flags: '01'`, `trace_sampled: true`, and no `span_id` key.

In `otlp.test.ts` add a case: a record whose `meta.context` is `{ trace_id: '<32 hex>', parent_span_id: '<16 hex>', trace_flags: '01' }` is sent with `traceId` set, `flags` set and no `spanId` key on the log record. Keep the existing case where `context.span_id` is present and is promoted.

**Verify**: `cd packages/logixlysia && bun test __tests__/enrichers/built-ins.test.ts` → the changed traceparent tests fail. The new OTLP case passes already (it pins that the adapter needs no change).

### Step 2: Rename the field

In `traceparentEnricher`, write the header's third field as `parent_span_id` and drop `span_id`. Rename the local variable to match. Update the function's JSDoc: it adds `trace_id`, `parent_span_id`, `trace_flags` and `trace_sampled`; the header's span belongs to the caller.

**Verify**: `cd packages/logixlysia && bun test __tests__/enrichers __tests__/adapters/otlp.test.ts __tests__/adapters/hyperdx.test.ts` → all pass. Then `bun test` in `packages/logixlysia` → all pass; fix any other test that asserted the old field from this enricher, and list each in your report.

### Step 3: Docs

- `enrichers.mdx`: the comment becomes `// → trace_id, parent_span_id, trace_flags, trace_sampled`. Rewrite the paragraph after it: the header carries the caller's span, recorded as `parent_span_id`; the OTLP and HyperDX adapters copy `trace_id` and `trace_flags` into the log record's native fields; a native `spanId` is set only when the context has a `span_id`, which `logixlysia/otel` supplies from the active span.
- `otlp.mdx` line 77: say that `trace_id` becomes `traceId` and `trace_flags` becomes `flags`, and that `span_id`, when present, becomes `spanId`; with `traceparentEnricher` alone the record carries the trace id and no span id.
- Any other in-scope page that says the traceparent enricher adds `span_id`: correct it.

**Verify**: `grep -rn "span_id" apps/docs/content/features/enrichers.mdx` → every remaining mention is about `parent_span_id` or about `logixlysia/otel`.

### Step 4: Changeset and full check

The changeset (minor) must state: `traceparentEnricher()` now writes the caller's span id as `parent_span_id` instead of `span_id`; OTLP and HyperDX records from it carry `traceId` and no `spanId`; a query or dashboard that read `context.span_id` from this enricher must read `context.parent_span_id`; `logixlysia/otel` is unchanged.

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- Changed expectations in `built-ins.test.ts`; one new OTLP case; any other test found by the grep in "Current state".

## Done criteria

- [ ] `bun run check` exits 0
- [ ] `grep -n "span_id" packages/logixlysia/src/enrichers.ts` shows only `parent_span_id` in the traceparent enricher
- [ ] The docs snippet checker passes (it runs inside `bun run check`)
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- Product code other than `adapters/otlp-core.ts` reads `context.span_id` and would lose data from this rename (`grep -rn "span_id" packages/logixlysia/src`). List what you found.

## Maintenance notes

- This is the one plan in the set that renames an output field. The reviewer should read the changeset first.
- Sentry and Datadog do not read these fields yet; when they do, they should read `parent_span_id` the same way.
