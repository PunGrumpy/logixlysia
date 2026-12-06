# Plan 220: The lists of what `autoRedact` masks, the comparison rows and the PostHog mapping match the code

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: this plan was written after plans 212 and 214 merged. Confirm both are on your base: `git log --oneline -30 | grep -c "mask well-known API key formats\|add a transport for PostHog Logs"` prints 2. If it does not, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: plans/212-auto-redact-masks-vendor-keys-and-private-keys.md, plans/214-posthog-logs-transport.md
- **Category**: docs
- **Planned at**: the merge commits of plans 212 and 214, 2026-12-07

## Why this matters

Plans 212 and 214 changed what the package does, and five places in the docs still describe it as it was. A reader who compares libraries on the comparison page is told `autoRedact` does not mask API keys or private keys, which is no longer true, and a reader who follows the migration page from the reference library's PostHog drain lands on the events transport although that drain sends to PostHog Logs by default.

## Current state

1. `apps/docs/content/usage.mdx`, the `autoRedact` comment in the configuration example: "Set to true to auto-redact sensitive PII (emails, IPs, credit cards, JWTs)". The rule set also masks URL passwords, `Bearer` and `Basic` credentials and, since plan 212, API keys with a well-known prefix and private key blocks.
2. `apps/docs/content/integrations/desertant.mdx`, first paragraph: "it masks emails, IP addresses, Luhn-valid card numbers, JWTs, and any value under a sensitive key name". Same gap.
3. `skills/logixlysia/SKILL.md`, the `autoRedact` comment in the configuration example: "Auto-redaction of PII (emails, JWTs, card numbers)". Same gap.
4. `apps/docs/content/comparison.mdx`, the row "Redaction of secrets and PII": this library's column lists "emails, IPs, cards, JWTs, URL passwords, bearer and basic credentials". The row "Built-in destinations" lists "PostHog" with no word of the two transports.
5. `apps/docs/content/migration-from-evlog.mdx`, the table "Drains vs transports": the reference's PostHog drain maps to `createPostHogTransport()`. That drain sends to PostHog Logs over OTLP unless `mode: 'events'` is set (the PostHog adapter in the reference's public source, read on 2026-12-06: "`'logs'` (default) — sends events to PostHog Logs via OTLP", "`'events'` — sends events to the `/batch/` API as custom PostHog events"). `createPostHogLogsTransport()` from plan 214 is the like-for-like target.

`apps/docs/content/configuration.mdx` and `SECURITY_MODEL.md` carry the full list and were updated by plan 212. The `autoRedact` doc comment in `src/types/config.ts` was updated there too.

Conventions for docs in this repo:

- Pages are MDX. Every unmarked ` ```ts ` block is compiled in CI by `apps/docs/scripts/typecheck-snippets.ts`, and since plan 217 the skill's and the README's blocks are too.
- The reference library is named only on `comparison.mdx` and `migration-from-evlog.mdx`.
- `bun run format` reformats code inside MDX fences. Commit what it changes in the files you touched only.

## Scope

**In scope** (the only files you should modify):

- `apps/docs/content/usage.mdx`
- `apps/docs/content/integrations/desertant.mdx`
- `skills/logixlysia/SKILL.md`
- `apps/docs/content/comparison.mdx`
- `apps/docs/content/migration-from-evlog.mdx`

**Out of scope** (do NOT touch, even though they look related):

- Anything under `packages/`. No changeset: nothing under `packages/logixlysia/src` is touched.
- `configuration.mdx` and `SECURITY_MODEL.md`, which are already correct.
- The reference library's column on the comparison page, except where a claim there is checked again and found wrong.

## Steps

### Step 1: The three shape lists

Name the shapes the code masks. In the two code comments keep it to one line: emails, IPs, cards, JWTs, credentials and well-known API keys. In `desertant.mdx` give the full list: emails, IP addresses, Luhn-valid card numbers, JWTs, URL passwords, `Bearer` and `Basic` credentials, API keys with a well-known prefix, private key blocks, and any value under a sensitive key name.

**Verify**: `grep -c "well-known" apps/docs/content/usage.mdx apps/docs/content/integrations/desertant.mdx skills/logixlysia/SKILL.md` prints 1 for each file.

### Step 2: The comparison rows

In the redaction row, add "API keys with a well-known prefix, private key blocks" to this library's by-value list. In the destinations row, write "PostHog (events or Logs)".

**Verify**: `grep -c "private key blocks" apps/docs/content/comparison.mdx` prints 1.

### Step 3: The migration row

Map the reference's PostHog drain to `createPostHogLogsTransport()` and say that `createPostHogTransport()` is the match for the drain's `mode: 'events'`.

**Verify**: `grep -c "createPostHogLogsTransport" apps/docs/content/migration-from-evlog.mdx` prints 1.

### Last step: full checks

Run `bun run format`, then `bun run lint` and `bun run typecheck`. Both exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed. Commit as two commits: `docs: list every value shape autoRedact masks` (step 1) and `docs(comparison): add API keys, private keys and the PostHog Logs transport` (steps 2 and 3).

## Test plan

- No new tests. The docs snippet checker compiles the edited blocks.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] The three `grep -c` checks above print the expected counts
- [ ] `bun run lint` exits 0, `bun run typecheck` exits 0
- [ ] `git diff --name-only <base>..HEAD` lists only in-scope files, and nothing under `packages/` or `.changeset/`
- [ ] The reference library's name appears in no file this plan touched other than the comparison and migration pages

## STOP conditions

Stop and report back (do not improvise) if:

- Plan 212 or plan 214 is not on your base.
- The reference library's PostHog drain no longer defaults to PostHog Logs when you read its source.

## Maintenance notes

- Five files list the masked shapes. `configuration.mdx` is the complete one; a later change could have the others link to it.
