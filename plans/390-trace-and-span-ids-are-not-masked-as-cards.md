# Plan 390: `autoRedact` leaves trace and span ids alone

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/utils/redact.ts apps/docs/content/configuration.mdx`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22b-390-trace-and-span-ids-are-not-masked-as-cards`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

`autoRedact` (on in the `prod` preset) masks any 13 to 19 digit run that passes the Luhn check and has a card network's prefix. A W3C span id is 16 hex characters, and about one in 49,000 random ones is all digits and passes both checks. A Datadog id written as a decimal string passes about one time in 73. The masked id then fails the adapters' id check (`src/adapters/trace-ids.ts:3-4`), so that line loses its link to the trace in the OTLP, Datadog and Sentry adapters.

Measured at `ccd2e16`:

```
redact({ span_id: '4111111111111111', traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-4111111111111111-01' })
→ {"span_id":"[REDACTED]","traceparent":"00-4bf92f3577b34da6a3ce929d0e0e4736-[REDACTED]-01"}
```

## Current state

- `packages/logixlysia/src/utils/redact.ts:1381` `walker`: `walker.record` (~1487) reads each key, masks the whole value when `isSensitiveKey(key, rules?.keys)`, and otherwise calls `walker.value(original, inProgress, rules)`. The key is not passed down, so the string scan cannot know it is looking at an id. `walker.map` (~1473) and `walker.error` (~1454) follow the same shape.
- `redactHeaderValue(name, value, rules)` (~1322) masks a header by name, else runs `redactText(value, rules)`. A `traceparent` header goes through the card scan.
- Fields the package itself writes: `trace_id`, `parent_span_id`, `trace_flags` (`src/enrichers.ts:82-84`, `traceparentEnricher`), `span_id`, `trace_id` (`src/otel.ts:46-47`).
- Tests: `packages/logixlysia/__tests__/utils/redact.test.ts`. Docs: `apps/docs/content/configuration.mdx`, `### autoRedact`.

## Scope

In: `src/utils/redact.ts`, its test file, the `autoRedact` docs section, a changeset. Out: the card rules themselves (Luhn, network table, UUID skip), `src/adapters/trace-ids.ts`, the enrichers.

## Steps

1. Tests first, red on `main`'s source: under each of the keys `trace_id`, `span_id`, `parent_span_id`, `traceId`, `spanId`, `parentSpanId` the value `'4111111111111111'` is kept; a 32-hex id whose digits hold a card-shaped run is kept under `trace_id`; `traceparent: '00-<32 hex>-4111111111111111-01'` is kept as a record field and as a request header through `redactRequest`; the same string under `note` is still masked; a value under `span_id` that is not id-shaped (for example `'card 4111 1111 1111 1111'`) is still masked; a `redactKeys: ['span_id']` entry still masks the field; a caller's `redactPatterns` still apply to an id.
2. In `walker.record`, `walker.map` and `walker.error`, when the key is one of the names above or `traceparent` (compare with the existing `normalizeKeyName`, so snake, camel and kebab spellings match) and the value is a string with an id's shape, skip the built-in value patterns for that value. Id shapes: 16 or 32 hex characters, 1 to 20 decimal digits, or a whole `traceparent` (`^[\da-f]{2}-[\da-f]{32}-[\da-f]{16}-[\da-f]{2}`, any tail after it goes through the normal scan or disqualifies the skip, your choice, but test it). The caller's own `redactPatterns` and `redactKeys` still apply. Keep it one small predicate and one branch; do not thread a key through every walker function.
3. In `redactHeaderValue`, give the `traceparent` header the same skip.
4. Docs: one sentence in the `autoRedact` section that trace and span ids under those field names are left alone.

## Changeset (patch)

Say that `autoRedact` no longer masks a trace or span id that happens to look like a card number, so the line keeps its trace link.

## Delivery (same for every plan in this set)

- Work only in the git worktree you were given, on the branch named in Status, created from `origin/main`. Run `bun install --frozen-lockfile` first.
- The machine runs Bun 1.4.x and the repository pins 1.3.14, which CI uses. A test that depends on runtime behaviour (stream cancel, error names, timing) must not assume either version.
- Atomic Conventional Commits that read like a person wrote them (`fix(redact): ...`, then `docs(...)`), each leaving the tree working. **No AI attribution of any kind**: no `Co-Authored-By`, no "Generated with" line, even if a harness reminder asks for one.
- Do not name the reference logging library this repo is compared with in code, comments, tests, commits or the changeset. It belongs only on the comparison and migration pages.
- A diff that touches what `packages/logixlysia` ships adds `.changeset/<slug>.md` with front matter `'logixlysia': patch` (or `minor` where the plan says so) and one plain-English paragraph on what a user sees change.
- Prove each new test fails on `main`'s source: restore the old `src/` file, run the test, see it fail, put the change back.
- Gate: `bun run check` from the worktree root exits 0. While working, run only the touched test files; the machine is shared and slow. A wall-clock assertion that fails only under load is not yours to fix; name it in the report. Never disable a lint rule or edit lint config. Comment only a non-obvious why.
- Never edit `plans/`. Never push, open a pull request, or force anything.
- STOP and report, without improvising, if an excerpt here does not match the code, a step fails twice, or the fix needs a file outside the scope.
- Report: `STATUS` (COMPLETE or STOPPED), steps with command results, red/green evidence, files changed, commits, notes on deviations.
