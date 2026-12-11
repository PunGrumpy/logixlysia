# Plan 266: The Datadog transport rejects a `site` that is not a bare hostname when it is created

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/datadog.ts packages/logixlysia/__tests__/adapters/datadog.test.ts apps/docs/content/adapters/datadog.mdx` Any output means the excerpts below may be stale: compare them against the live code, and on a mismatch STOP.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx / bug
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

`createDatadogTransport` puts `site` straight into the intake URL. A user who copies the address bar (`https://datadoghq.eu`, `app.datadoghq.eu`) or adds a trailing slash (`datadoghq.eu/`) gets a transport that is created without complaint and then fails on every flush: `https://http-intake.logs.https://datadoghq.eu/api/v2/logs` fails with `request failed (ENOTFOUND)`, and the logs are dropped. The other adapters reject a bad endpoint when they are created (Axiom's `edge` check, `resolveEndpoint` in `src/adapters/shared.ts`). After this plan, a `site` (or `DD_SITE`) that is not a bare hostname throws at creation with a message that names `site (DD_SITE)`, gives an example, and, when the mistake is recognizable, the site the user meant.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/datadog.ts` — the adapter. The site is read and used without a check:

  ```ts
  // src/datadog.ts:105
  const site = options.site ?? envString('DD_SITE') ?? DEFAULT_SITE
  // src/datadog.ts:149
  url: `https://http-intake.logs.${site}/api/v2/logs`
  ```

  The only check today is `resolveEndpoint` inside `createHttpTransport`, which throws only when the whole URL fails to parse (`site: 'bad site'`, test at `__tests__/adapters/datadog.test.ts:186`).

- The house pattern for a domain option is Axiom's `edge`, `src/axiom.ts:19` and `37-46`:

  ```ts
  const EDGE_DOMAIN = /^[a-z0-9][a-z0-9.-]*(?::\d+)?$/iu
  // ...
  throw transportError(
    'Axiom',
    "edge (AXIOM_EDGE) must be a domain without a scheme or a path, such as 'eu-central-1.aws.edge.axiom.co'. Pass a full URL as edgeUrl"
  )
  ```

  `transportError(adapter, detail)` (`src/adapters/shared.ts:176`) prefixes `[logixlysia] <adapter> transport: `. Axiom's tests (`__tests__/adapters/axiom.test.ts:280-300`) also assert that the message does not echo the bad value, since an endpoint can carry credentials.

- Datadog sites as of today: `datadoghq.com` (US1), `us3.datadoghq.com`, `us5.datadoghq.com`, `datadoghq.eu`, `ap1.datadoghq.com`, `ap2.datadoghq.com`, `ddog-gov.com`. The web app lives at `app.<site>` for US1, EU and US1-FED, and that host is what users copy. No allowlist exists anywhere in the codebase.

- Docs: `apps/docs/content/adapters/datadog.mdx` lists `site` in the options table (line 64), `DD_SITE` in the env table (line 45), and a "Wrong region" troubleshooting bullet (line 88).

## Design decision

A shape check, not an allowlist: Datadog adds sites (`ap2` is recent), and an allowlist would break a new region until a release. The check is a bare hostname of dot-separated labels (`[a-z0-9]`, inner `-`), at least two labels, no port, no scheme, no path, no whitespace; plus a rejection of a leading `app.` or `http-intake.logs.` label, which no Datadog site has. The message does not echo the raw value (it can hold anything, matching Axiom's tests); instead, when parsing the value as a URL and dropping those prefixes yields a valid site, it says `Did you mean '<that site>'?`. That suggestion is only ever a validated hostname, so it cannot carry userinfo, a path or a query. The API key is never part of the message.

## Commands you will need

| Purpose | Command (from `packages/logixlysia/`) | Expected on success |
| --- | --- | --- |
| Focused tests | `bun test __tests__/adapters/datadog.test.ts` | all pass |
| Full check (repo root) | `bun run check` | exit 0 |

## Scope

**In scope**: `packages/logixlysia/src/datadog.ts`, `packages/logixlysia/__tests__/adapters/datadog.test.ts`, `apps/docs/content/adapters/datadog.mdx`, `.changeset/datadog-site-is-checked-at-creation.md` (create).

**Out of scope**: other adapters; `src/adapters/shared.ts` (no shared helper is needed for one caller); the public `DatadogTransportOptions` type (only its doc comment may change).

## Git workflow

- Branch `improve/p19-266-datadog-site-is-checked-at-creation` from `origin/main`.
- Commits: `fix(datadog): reject a site that is not a bare hostname at creation` (source, tests, changeset), `docs(datadog): say what site accepts` (docs page).

## Steps

### Step 1: Write the failing tests

In `__tests__/adapters/datadog.test.ts`, next to `throws for a site that produces an invalid URL`, add:

- each of `https://datadoghq.eu`, `app.datadoghq.eu`, `datadoghq.eu/`, `http-intake.logs.datadoghq.eu`, `datadoghq.eu:443`, ` datadoghq.eu`, `datadoghq`, `''` throws a message containing `site (DD_SITE)` and an example;
- the first five suggest `Did you mean 'datadoghq.eu'?`; a value with userinfo or a path (`https://user:pw@datadoghq.eu/x`) never echoes `user`, `pw` or `/x`; the API key never appears;
- the same check applies to `DD_SITE`;
- `datadoghq.com`, `us3.datadoghq.com`, `us5.datadoghq.com`, `datadoghq.eu`, `ap1.datadoghq.com`, `ddog-gov.com` are accepted and posted to `https://http-intake.logs.<site>/api/v2/logs`.

**Verify**: `bun test __tests__/adapters/datadog.test.ts` → the new rejection tests fail on `origin/main`.

### Step 2: Check the site in `src/datadog.ts`

Add a `DATADOG_SITE` regex and a `resolveSite(site)` function that returns the site or throws `transportError('Datadog', "site (DD_SITE) must be a Datadog site hostname without a scheme, a path, a port or an 'app.' prefix, such as 'datadoghq.com' or 'datadoghq.eu'." + suggestion)`. Call it on the resolved value at line 105. Update the `site` doc comment to say what is rejected.

**Verify**: focused tests pass.

### Step 3: Changeset and docs

`.changeset/datadog-site-is-checked-at-creation.md`, `'logixlysia': patch`. In the docs page, say in the options table and the troubleshooting list that `site` is the bare hostname and that a URL or `app.` host throws at creation.

**Verify**: `bun run check` from the repo root → exit 0.

## Done criteria

- [ ] `bun test __tests__/adapters/datadog.test.ts` passes, with the new tests failing on `1f3f0d3`
- [ ] `bun run check` exits 0
- [ ] `git diff --stat origin/main...HEAD` lists only the in-scope files

## STOP conditions

- `src/datadog.ts:105` or `:149` no longer match the excerpts.
- An existing test relies on a `site` with a port, path or scheme (that would mean a supported use, such as a proxy, that this plan would break).
- The API snapshot in `__tests__/api/__snapshots__/` changes (the public type must not).

## Maintenance notes

- A proxy in front of the intake cannot be set through `site`; if users ask for one, add an explicit `endpoint`/`url` option rather than loosening this check.
- A reviewer should confirm the message never includes the raw value and that the suggestion only appears when it is a valid site.
