# Plan 391: `autoRedact` masks `DBPassword`, `JWTSecret` and `db.password` like `dbPassword`

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/utils/redact.ts packages/logixlysia/src/logger/pino-key-mask.ts`. Plan 390 changes `redact.ts` first; its change to the walker is expected. Any other mismatch with the excerpts below is a STOP condition.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW to MED (more keys are masked) · **Category**: security · **Depends on**: 390 (same file)
- **Branch**: `improve/p22b-391-secret-keys-with-acronyms-or-dots-are-masked`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

`autoRedact` decides by key name. The name is split into words only at a lower-to-upper boundary and at `_`, so a name that starts with an acronym or uses another separator is one unknown word and its value is written in clear. Measured at `ccd2e16` with `isSensitiveKey`: `false` for `DBPassword`, `SMTPPassword`, `APISecret`, `JWTSecret`, `XSRFToken`, `IDToken`, `SSHPrivateKey`, `db.password`, `auth.token`, `http.request.header.authorization` and `api key`; `true` for `dbPassword`, `apiSecret`, `db_password`. With `preset: 'prod'` those values reach the console, files and every transport. `store.pino` uses the same function, so it misses the same names.

## Current state

`packages/logixlysia/src/utils/redact.ts:206-214`:

```ts
const CAMEL_CASE_BOUNDARY_REGEX = /(?<before>[a-z0-9])(?<after>[A-Z])/gu

const normalizeKeyName = (key: string): string =>
  key
    .replaceAll(CAMEL_CASE_BOUNDARY_REGEX, '$<before>-$<after>')
    .replaceAll('_', '-')
    .toLowerCase()
```

`isSensitiveByDefault` (~235) checks the normalized name against `DEFAULT_REDACT_KEYS`, then its `-` separated parts against `SENSITIVE_KEY_PARTS` (any part), `SENSITIVE_LAST_KEY_PARTS` (last part) and a qualified `key`. `isSensitiveKey` (~295) caches the default answer per key in a bounded map, then for `redactKeys` calls `normalizeExtraKeys(extraKeys).has(normalizeKeyName(key))`, which normalizes the key again on every record. `src/helpers/status.ts` already splits acronyms with a second boundary rule (`CAMEL_BOUNDARY_2`); read it for the pattern.

`src/logger/pino-key-mask.ts:92` calls `isSensitiveKey`. `buildPinoRedactPaths` (~336) builds pino paths from `redactKeys`; plan 373 made a `redactKeys` entry that starts with `context.`, `request.` or `error.` warn at startup. Tests: `__tests__/utils/redact.test.ts` (~1312, a table of key names), `__tests__/logger/pino-auto-redact.test.ts`.

## Scope

In: `src/utils/redact.ts` (`normalizeKeyName`, `isSensitiveKey` and their caches), the two test files, `apps/docs/content/configuration.mdx` where it describes which key names are masked, a changeset. Out: the word lists, the value patterns, the pino path builder's quoting, the dotted-key warning from plan 373 (it must still fire and still say the same thing).

## Steps

1. Tests first, red on `main`'s source: a table over every name in "Why this matters", for `isSensitiveKey` and through `redact`, plus one `store.pino` case. Add the names that must stay unmasked and check they still are: `monkey`, `keyboard`, `tokenizer`, `passwordless` is your call (say which way and why), `IDs`, `URLPath`, `userID`.
2. Split an acronym from the word after it (`DBPassword` → `db-password`, `XSRFToken` → `xsrf-token`, `IDToken` → `id-token`) and treat `.`, space, `:` and `/` as separators like `_`. Every name that is masked today must still be masked: run the whole existing table unchanged.
3. Second commit (`perf(redact): ...`): with `redactKeys` set, a key that is not sensitive by default is normalized again on every record. Cache the normalized name, bounded the way `sensitiveByDefault` is. Show the effect with a before/after timing of `redact` on a 30-field record with one `redactKeys` entry, run three times each, and put the numbers in the report. If the machine is too loaded to show a stable difference, say so and keep the commit only if the code is simpler or equal.
4. Docs: name the separators and the acronym rule in one or two sentences.

## Changeset (patch)

Say which kinds of key names are now masked that were not, with two examples, and that a `redactKeys` entry such as `user.email` now also matches `userEmail` and `user_email`.

## STOP conditions specific to this plan

- A name that is masked at `ccd2e16` stops being masked.
- The plan 373 startup warning changes its text or stops firing.

## Delivery

Follow the Delivery section of `plans/390-trace-and-span-ids-are-not-masked-as-cards.md`. It is the same for every plan in this set.
