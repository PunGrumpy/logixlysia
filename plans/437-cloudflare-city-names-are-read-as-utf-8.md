# Plan 437: `geoEnricher` reads Cloudflare's city names as UTF-8

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/enrichers.ts apps/docs/content/features/enrichers.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p24-437-cloudflare-city-names-are-read-as-utf-8`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

Cloudflare sends `cf-ipcity` as raw UTF-8 bytes (its Managed Transforms reference says it converts non-ASCII characters in location headers to UTF-8). `Headers.get` returns bytes as Latin-1, so `São Paulo` is logged as `SÃ£o Paulo` and `กรุงเทพ` as noise. Vercel percent-encodes instead, which is decoded, and the Netlify header has its own decoder.

## Current state

`packages/logixlysia/src/enrichers.ts` (~line 223):

```ts
/** Vercel percent-encodes city names, so `S%C3%A3o%20Paulo` must be decoded. */
const decodeHeaderValue = (value: string): string => {
  try {
    return decodeURIComponent(value).slice(0, GEO_STRING_MAX)
  } catch {
    return value.slice(0, GEO_STRING_MAX)
  }
}
```

`readNetlifyGeo` in the same file shows the strict decode: `new TextDecoder('utf-8', { fatal: true }).decode(bytes)`.

## Scope

In: `packages/logixlysia/src/enrichers.ts` (`decodeHeaderValue`), its test file under `packages/logixlysia/__tests__/enrichers/`, the `geoEnricher` section of `apps/docs/content/features/enrichers.mdx`, a changeset.

Out: the Netlify path, the code fields.

## Steps

1. When every character is at most U+00FF and one is above U+007F, read the characters as bytes and decode them as strict UTF-8. On failure keep the value. Then percent-decode as today.
2. Cut to `GEO_STRING_MAX` last, and not in the middle of a surrogate pair.
3. Tests: a request over a real socket (`Bun.listen` client or `node:net`) with raw UTF-8 bytes for `São Paulo` and `กรุงเทพ`; a value that is real Latin-1 (`São` as one byte `E3`) stays; Vercel's form stays; a string that is already decoded (above U+00FF) stays.
4. Docs: the sentence on Vercel also names Cloudflare.

## Changeset

Patch.

## STOP conditions specific to this plan

- `new Request` in a test accepts the raw bytes in a different form than a real server delivers: trust the socket test.

## Maintenance notes

Any other header with free text from a proxy has the same problem; reuse this function.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
