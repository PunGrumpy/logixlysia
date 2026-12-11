# Plan 264: Each `redactKeys` list is normalised once, not on every key check

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/utils/redact.ts packages/logixlysia/src/logger/pino-key-mask.ts packages/logixlysia/__tests__/utils/redact.test.ts` prints nothing. Anything else is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

With `autoRedact` on, every record key, query name and header name goes through `isSensitiveKey`. When the user sets `redactKeys`, that function runs a regex replace on every `redactKeys` entry for every key it checks, so the same few strings are rewritten thousands of times per request. An audit probe measured 0.20 µs per call with no extra keys and 11.4 µs with ten; the whole plugin under `preset: 'prod'` went from 32 to 46.5 to 97.5 µs per request with 0, 1 and 10 `redactKeys`. Normalising each list once makes the cost of `redactKeys` close to flat, and the same keys are masked.

## Current state

Paths are relative to `packages/logixlysia/`.

- `src/utils/redact.ts` — key normalisation and the sensitive-key check.
- `src/logger/pino-key-mask.ts:92` — the pino logger calls `isSensitiveKey(key, walk.extraKeys)` for each key it walks.
- `__tests__/utils/redact.test.ts` — unit tests for `isSensitiveKey` and `redact`.

`src/utils/redact.ts:202-206`:

```ts
const normalizeKeyName = (key: string): string =>
  key
    .replaceAll(CAMEL_CASE_BOUNDARY_REGEX, '$<before>-$<after>')
    .replaceAll('_', '-')
    .toLowerCase()
```

`src/utils/redact.ts:255-274` (the default answer is already cached per key in `sensitiveByDefault`; only the extra-key branch repeats work):

```ts
export const isSensitiveKey = (
  key: string,
  extraKeys?: readonly string[]
): boolean => {
  let sensitive = sensitiveByDefault.get(key)
  // ... fills sensitiveByDefault ...
  if (sensitive || extraKeys === undefined || extraKeys.length === 0) {
    return sensitive
  }
  const normalized = normalizeKeyName(key)
  return extraKeys.some(extraKey => normalizeKeyName(extraKey) === normalized)
}
```

Callers pass `rules?.keys` (`src/utils/redact.ts:672, 807, 894, 979, 1106, 1129, 1159`), which `src/logger/emit.ts:176` sets to `config.redactKeys`. `resolveOptions` only validates that array (`src/config/resolve-options.ts:432-449`), it does not copy it, so one array identity serves the plugin's whole life.

Convention: module-level caches in this file are plain `Map`s (`sensitiveByDefault`, `src/utils/redact.ts:253`); per-request state elsewhere lives in `WeakMap`s keyed by an object (`src/index.ts`). A cache keyed by the caller's array follows the second.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install` | exit 0 |
| Focused tests | `cd packages/logixlysia && bun test __tests__/utils/redact.test.ts __tests__/logger/pino-auto-redact.test.ts __tests__/config/redact-keys-format-validation.test.ts` | 0 fail |
| Everything | `bun run check` (repo root) | exit 0 |

## Scope

**In scope**:

- `packages/logixlysia/src/utils/redact.ts`
- `packages/logixlysia/__tests__/utils/redact.test.ts`
- `.changeset/redact-keys-are-normalised-once.md` (create)

**Out of scope**: `resolve-options.ts` (copying or freezing the user's array changes their object), `buildPinoRedactPaths`, docs (no behaviour or API change).

## Steps

1. In `src/utils/redact.ts`, add a `WeakMap<readonly string[], Set<string>>` and a helper that returns the normalised `Set` for an array, filling it on first use. In `isSensitiveKey`, replace the `some(...)` with one `normalizeKeyName(key)` and a `Set.has`. Keep the early return for an empty or missing list.
2. Add a test to the `isSensitiveKey` block: with one array `['customer_email']`, called twice, `customerEmail`, `Customer-Email` and `CUSTOMER_EMAIL` are sensitive and `customer` is not; `redact({ customerEmail, customer }, { keys })` masks only the first.
3. Add the changeset (`'logixlysia': patch`).
4. Measure before and after with a probe outside the repo (`redact` on a 30-field record with 0 and 10 extra keys; the plugin under `preset: 'prod'` with 0, 1 and 10 `redactKeys`). Report ratios, not absolutes: the box is loaded. Do not commit the probe.

## Done criteria

- [ ] `grep -c "extraKeys.some" packages/logixlysia/src/utils/redact.ts` prints `0`
- [ ] Focused tests: 0 fail
- [ ] Replacing `extraKeys.map(normalizeKeyName)` with `extraKeys` in the cache makes the new test fail (mutation check, then restore)
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files

## STOP conditions

- The code does not match the excerpts above.
- An existing redaction test changes result.
- `redactKeys` reaches `isSensitiveKey` as a new array per record (the cache would never hit); report the call site.

## Maintenance notes

- The cache is keyed by array identity. An app that mutates `config.redactKeys` in place after the first record is not seen by `isSensitiveKey`; it was already not seen by pino's redact paths, which `buildPinoRedactPaths` builds once. This is not documented behaviour.
- A caller of the exported `redact()` that passes a fresh array literal per call still gains: the list is normalised once per call instead of once per key.
