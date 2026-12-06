# Plan 207: The comparison and migration pages cover route filters, redaction, `waitUntil` and the level floor

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- apps/docs/content/comparison.mdx apps/docs/content/migration-from-evlog.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

`apps/docs/content/migration-from-evlog.mdx` walks a user from the other library's Elysia integration to Logixlysia, option by option. It has no entry for four options a migrating app is likely to use, although Logixlysia has a counterpart for each. A user who follows the page drops route filtering, redaction and the serverless flush without a warning. `apps/docs/content/comparison.mdx` lists the other library's redaction built-ins and leaves out three that the other library has had as opt-in since its 2.35 line, which makes URL-password masking read as something only Logixlysia does.

These two pages are the only places in this repository that name the other library. That stays true.

## Current state

The facts below were checked against version 2.39.0 of the other library and this repository at `bada614`.

**Migration page.** Its sections are: Plugin setup, Context accumulation, Emitting the request log, AI metrics, Tracing, Drains vs transports, Sampling, Enrichers, Structured errors. `grep -n "include\|exclude\|waitUntil\|redact\|minLevel" apps/docs/content/migration-from-evlog.mdx` finds no mapping for these options.

| The other library's option (on its middleware) | What it does there | Logixlysia counterpart | Where it is defined here |
| --- | --- | --- | --- |
| `include: string[]` | Route globs to log; all routes when unset | `config.logFilter.include` | `packages/logixlysia/src/types/config.ts` (search `include`) |
| `exclude: string[]` | Route globs to skip; wins over `include` | `config.logFilter.exclude` | same file |
| `redact: boolean \| RedactConfig` | Built-in masking of secrets and personal data | `config.autoRedact: true`, with `redactKeys` and `redactPatterns` for your own keys and value shapes | same file, lines 325-345 |
| `waitUntil: (promise) => void` | Serverless hook that keeps the function alive for delivery | `config.waitUntil`, same shape | same file (search `waitUntil`) |
| `sampling.minLevel: 'debug' \| 'info' \| 'warn'` | A floor: drops every event below the level, before sampling | `config.logFilter.level`, an allow-list: `minLevel: 'warn'` becomes `level: ['WARNING', 'ERROR']` | same file, line 64 |

Before writing, read the Logixlysia side of each row in `apps/docs/content/configuration.mdx` and `apps/docs/content/features/filtering.mdx` and use the same names and link targets those pages use. In particular confirm which of `include` and `exclude` wins when both match, and say what Logixlysia does, not what the other library does.

**Comparison page.** `apps/docs/content/comparison.mdx:15`, the "Redaction of secrets and PII" row, says of the other library: "Built in: by key name and by value (cards, emails, IPv4 addresses, phone numbers, JWTs, bearer tokens, IBANs). On by default in production once `initLogger()` has run; registering the Elysia plugin alone does not turn it on". the other library also has three built-ins that run only when listed in its `builtins` option: `apiKeys`, `privateKey` and `urlPassword`.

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

- `apps/docs/content/migration-from-evlog.mdx`
- `apps/docs/content/comparison.mdx` (the redaction row only)

**Out of scope** (do NOT touch):

- Every other file. No source, no tests, no changeset.
- The page's slug, its title, the navigation files and the site footer.
- The Tracing and Sampling sections of the migration page, except to add the `minLevel` sentence under Sampling.
- Claims about the other library that this plan does not list. Do not add any from memory.

## Git workflow

- You are already on branch `docs/comparison-migration-options` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs. This plan is the exception: it edits the two pages that already name the other library, and may name it there and nowhere else. Commit messages and the pull request say "the comparison page" and "the migration page" without the library's name.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes no shipped source, so it adds no changeset.

## Steps

### Step 1: Add the four mappings to the migration page

Add a section, placed after "Plugin setup" or wherever it reads best in the page's flow, titled in the page's style (for example "Route filters, redaction and serverless delivery"). In the page's existing voice, with one short code block showing the Logixlysia side:

- `include` and `exclude` map to `config.logFilter.include` and `config.logFilter.exclude`, with a link to the filtering page.
- `redact: true` maps to `config.autoRedact: true`; custom keys and patterns go in `redactKeys` and `redactPatterns`; link to the `autoRedact` section of the configuration page. Say that the `prod` preset turns `autoRedact` on.
- `waitUntil` maps to `config.waitUntil` with the same function; link to its configuration section.

Under "Sampling", add one sentence: `sampling.minLevel` has no single-option counterpart; list the levels to keep in `config.logFilter.level`, so `minLevel: 'warn'` becomes `level: ['WARNING', 'ERROR']`.

**Verify**: `grep -c "logFilter" apps/docs/content/migration-from-evlog.mdx` → at least `2`. `grep -n "waitUntil\|autoRedact" apps/docs/content/migration-from-evlog.mdx` → both present.

### Step 2: Complete the comparison row

In the other library's cell of the redaction row, after the list of default built-ins, add that API keys, private keys and URL passwords are opt-in built-ins. Change nothing else in the row.

**Verify**: `grep -n "opt-in" apps/docs/content/comparison.mdx` → one match in the redaction row.

### Step 3: Full check

**Verify**: `bun run check` → exit 0, `0 fail`. `git diff --stat origin/main` → exactly the two pages.

## Test plan

No tests. The snippet checker inside `bun run check` compiles the new code block; write it so it compiles (look at how the page's other blocks import `logixlysia`).

## Done criteria

- [ ] `bun run check` exits 0
- [ ] `git diff --stat origin/main` lists exactly `apps/docs/content/migration-from-evlog.mdx` and `apps/docs/content/comparison.mdx`
- [ ] `git log origin/main..HEAD --format=%B | grep -ci "$(ls apps/docs/content | sed -n 's/^migration-from-\(.*\)\.mdx$/\1/p')"` prints `0`

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- The migration page already maps one of the four options.
- A Logixlysia option named in the table does not exist under that name in `packages/logixlysia/src/types/config.ts`.

## Maintenance notes

- Two other plans in this set change behaviour the page relies on: a glob ending in `/**` will match its base path, and the traceparent enricher will record the caller's span as a parent. After both, the page's existing `paths: ['/checkout/**']` example and its tracing section describe the same behaviour on both sides and need no edit.
- The other library's facts were read from its 2.39.0 source. Re-check them when that library's major or minor version moves.
