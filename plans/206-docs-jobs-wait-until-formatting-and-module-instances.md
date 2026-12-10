# Plan 206: The docs say what failed jobs, `waitUntil`, `{ip}`, `{query}`, a module's own instance and a bundled app do

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- apps/docs/content packages/logixlysia/README.md skills/logixlysia/SKILL.md` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

Seven places in the docs state something the code does not do, or leave out an option that shipped in 6.16.0. Each was checked against the source and, where behaviour was in question, against a probe. A user who follows the jobs page loses the lines that explain a failed job; a serverless user never learns that `waitUntil` exists from the README, the shipped agent skill, or the "nothing arrives" troubleshooting; and a team that gives a module its own plugin instance under a root instance gets none of that instance's options, while the usage page says they do.

This plan changes prose only. No source file, no test, no changeset.

## Current state

Each item gives the file, the text today, the fact, and the evidence.

**1. Failed jobs.** `apps/docs/content/features/background-jobs.mdx:95-101`:

```md
A successful job is head sampled like any other `INFO` line. With `sampling.head: { INFO: 0 }` it writes nothing, so give the jobs you care about a `tail.paths` rule:

sampling: { head: { INFO: 0 }, tail: { paths: ['/nightly-sync'] } }

A job that throws is kept by the `ERROR` line, along with the lines it buffered. A `tail.keep` predicate receives the thrown value as `error`, …
```

Fact: a failed job's `ERROR` line is always written, but the lines it buffered are replayed only when a tail rule matches the job. `packages/logixlysia/src/sampling/index.ts:225-227` returns no records unless `matchesTail(...)`. Probe with `head: { INFO: 0 }` and a failing job that logged `step one`: with `tail: {}` or a `paths` rule that does not match the job's name, only `JOB:ERROR:boom:500`; with `tail: { status: 500 }`, `JOB:INFO:step one` then `JOB:ERROR:boom:500`.

**2. Sampling scope.** `apps/docs/content/features/sampling.mdx:114`: "Tail buffering applies to HTTP requests the plugin opens and closes." Fact: jobs run through `runJob` buffer and are rescued the same way (the probe in item 1).

**3. Format tokens.** `apps/docs/content/features/formatting.mdx:29` and `:37`:

```md
| `{query}` | Raw query string (e.g. `?id=123`) | | `{ip}` | Client IP address (from `x-forwarded-for` or `x-real-ip`; empty when testing locally without these headers) |
```

Facts: `{ip}` is filled only when `config.ip` is `true` (`packages/logixlysia/src/logger/create-logger.ts`, search `config?.ip === true`); a probe with an `x-forwarded-for` header and no `ip` option printed `ip=`. With `autoRedact` on, `{query}` is the masked query; a probe printed `?token=redacted&x=1`. `apps/docs/content/configuration.mdx` already says both in its `ip` and query sections; copy its wording (`grep -n "ip: true\|{query}" apps/docs/content/configuration.mdx`).

**4. A module's own instance under a root instance.** `apps/docs/content/usage.mdx:45` (under "Using the plugin in several modules") says that if each module calls `logixlysia()` again, each module's routes are still logged through its own instance. That holds for sibling modules. It does not hold when the root app also uses the plugin: Elysia deduplicates plugins by name, every instance is `new Elysia({ name: 'Logixlysia' })` (`packages/logixlysia/src/index.ts`, search `name: 'Logixlysia'`), and the module's copy is dropped. Probe: root app with instance A, a module with instance B that sets `requestId: true` and its own transport; a request to the module's route gave `x-request-id=null`, two lines on A's transport and none on B's, with `aot` on and off. `apps/docs/content/features/request-id.mdx` has a "Several plugin instances" section that should carry the same caveat.

**5. `waitUntil` and `deploymentEnricher` are missing where users look.** Both shipped in 6.16.0. `waitUntil` appears only in `configuration.mdx`, `features/transports.mdx` and `adapters/overview.mdx`. Missing from:

- `packages/logixlysia/README.md:113-126`, the Features list. Line 120 also lists the enrichers as "trace, user agent, geo, and size" and leaves out deployment.
- `skills/logixlysia/SKILL.md` (no mention of `waitUntil` anywhere).
- `apps/docs/content/faq.mdx:318-325`, the "Logs are not appearing" checklist.
- The "Nothing arrives" troubleshooting bullets that tell users to call `flush()` before exit, which a frozen serverless function cannot do: `apps/docs/content/adapters/axiom.mdx:110`, `hyperdx.mdx:93`, `otlp.mdx:105`.

What `waitUntil` is, from `apps/docs/content/configuration.mdx` (read its `waitUntil` section before writing): a `config.waitUntil` function, such as the one from `@vercel/functions` or a Cloudflare `ExecutionContext`, that the plugin hands each request's flush to, so a serverless function stays alive until that request's logs are delivered.

**6. The changeset rule.** `apps/docs/content/contributing.mdx:95` says "Any change under `packages/logixlysia/` needs a changeset." The check (`scripts/check-changeset.ts`, `SHIPPED_SOURCE = 'packages/logixlysia/src/'`) and `.github/CONTRIBUTING.md` cover `packages/logixlysia/src/` only.

**7. Bundled apps.** `apps/docs/content/faq.mdx:46-54`, "Can I bundle my app to CommonJS?", lists three things that stay off: uncolored console lines, no gzip of rotated files, no OpenTelemetry enricher fields. The first and third also happen in an ESM bundle deployed without a `node_modules` folder, because `chalk` and `@opentelemetry/api` are resolved at run time with `createRequire(import.meta.url)` (`packages/logixlysia/src/logger/create-logger.ts:71`, `packages/logixlysia/src/helpers/otel-api.ts:27`). Probe: an ESM bundle from `bun build --target=node --format=esm` still contains `requireChalk("chalk")`, and in a folder without `node_modules` both packages fail to resolve with `MODULE_NOT_FOUND`.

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

The docs code blocks are compiled by `apps/docs/scripts/typecheck-snippets.ts` inside `bun run check`. A block marked `check=skip` is exempt; mark a new sketch that way only when a neighbouring sketch already is.

## Scope

**In scope** (the only files you should modify):

- `apps/docs/content/features/background-jobs.mdx`
- `apps/docs/content/features/sampling.mdx` (the Scope paragraph only)
- `apps/docs/content/features/formatting.mdx` (the two table rows)
- `apps/docs/content/usage.mdx` and `apps/docs/content/features/request-id.mdx` (the several-instances text)
- `apps/docs/content/faq.mdx`
- `apps/docs/content/adapters/axiom.mdx`, `hyperdx.mdx`, `otlp.mdx` (the "Nothing arrives" bullet only)
- `apps/docs/content/contributing.mdx` (the one sentence)
- `packages/logixlysia/README.md`
- `skills/logixlysia/SKILL.md`

**Out of scope** (do NOT touch):

- Any file under `packages/logixlysia/src` or `packages/logixlysia/__tests__`.
- `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-evlog.mdx`.
- The "Path globs" table in `sampling.mdx` and the endpoint and `404` lines of `otlp.mdx` and `hyperdx.mdx`: other plans edit those lines.
- Behaviour. If you think the code should change instead of a sentence, say so in your report and leave it.

## Git workflow

- You are already on branch `docs/seventeenth-pass-accuracy` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes no shipped source, so it adds no changeset.

## Steps

Write in the pages' existing voice: short declarative sentences, no marketing words, no long dashes added.

### Step 1: Jobs and sampling scope

In `background-jobs.mdx`, replace the sentence "A job that throws is kept by the `ERROR` line, along with the lines it buffered." with: a job that throws always writes its `ERROR` line; the lines it buffered are replayed only when a tail rule matches the job, so add `status: 500` to the rule to keep a failed job's trail. Change the example to `tail: { paths: ['/nightly-sync'], status: 500 }`. Keep the `tail.keep` sentence.

In `sampling.mdx` line 114, say tail buffering applies to HTTP requests and to jobs run with `runJob`. Keep the WebSocket and `createLogger` sentences.

**Verify**: `grep -n "along with the lines it buffered" apps/docs/content/features/background-jobs.mdx` → no match. `grep -n "runJob" apps/docs/content/features/sampling.mdx` → at least one match.

### Step 2: Format tokens

In `formatting.mdx`: the `{query}` row says the query string, masked when `autoRedact` is on; the `{ip}` row says it is empty unless `ip: true` is set, then the client IP from `x-forwarded-for` or `x-real-ip`.

**Verify**: `grep -n "ip: true" apps/docs/content/features/formatting.mdx` → one match.

### Step 3: Module instances

In `usage.mdx`, after the sentence about each module calling `logixlysia()` again, add: this holds for sibling modules; when the app that mounts the modules also uses the plugin, Elysia keeps only that first instance for HTTP requests, and a module's own options (its transports, request ID, enrichers and sampling) do nothing; create the plugin once and `.use()` it everywhere when you want one configuration. Add one sentence with the same fact to the "Several plugin instances" section of `request-id.mdx`.

**Verify**: `grep -n "do nothing\|keeps only" apps/docs/content/usage.mdx` → at least one match.

### Step 4: `waitUntil` and the deployment enricher

- README Features list: add a line in the list's style, for example `- **Serverless**: \`waitUntil\` keeps a function alive until each request's logs are delivered. [Docs](https://logixlysia.vercel.app/docs/configuration#waituntil)`. Check the anchor exists (`grep -n "waitUntil" apps/docs/content/configuration.mdx` and use that heading's slug). Change the enrichers line to "trace, user agent, geo, size, and deployment fields".
- `SKILL.md`: add a short section on serverless delivery, with the `waitUntil` example from `configuration.mdx` copied exactly, placed near the transports or adapters guidance.
- `faq.mdx` "Logs are not appearing": add a fifth item: on a serverless platform, pass `waitUntil`, or batched adapter logs are lost when the function freezes.
- The three adapter "Nothing arrives" bullets: add that on a serverless platform `waitUntil` does this after each request, linking `/docs/configuration#waituntil` (same anchor check).

**Verify**: `grep -c "waitUntil" packages/logixlysia/README.md skills/logixlysia/SKILL.md apps/docs/content/faq.mdx apps/docs/content/adapters/axiom.mdx apps/docs/content/adapters/hyperdx.mdx apps/docs/content/adapters/otlp.mdx` → every file reports at least `1`.

### Step 5: Changeset rule and bundles

- `contributing.mdx:95`: "Any change under `packages/logixlysia/src/` needs a changeset."
- `faq.mdx`: after the three-item CommonJS list, add: the first and third also apply to an ESM bundle deployed without a `node_modules` folder, because `chalk` and `@opentelemetry/api` are loaded from `node_modules` at run time; keep those two packages installed beside the bundle, or mark them external and ship `node_modules`.

**Verify**: `grep -n "packages/logixlysia/src/" apps/docs/content/contributing.mdx` → one match in the Changesets section.

### Step 6: Full check

**Verify**: `bun run check` → exit 0, `0 fail`. `git diff --stat origin/main -- packages/logixlysia/src packages/logixlysia/__tests__` → empty.

## Test plan

No tests. The docs snippet checker and the docs build inside `bun run check` are the gate. One commit per step is the right size.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] Each step's grep verification holds
- [ ] No file under `packages/logixlysia/src` or `__tests__` is modified
- [ ] No `.changeset` file is added (the changeset check requires one only for `src/`)
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- A sentence quoted in "Current state" is no longer on its page.
- `configuration.mdx` has no `waitUntil` section to copy the example from.

## Maintenance notes

- Items 3 and 4 document behaviour that a later change may alter (putting the IP on the record, or making a module's instance win). Whoever changes the behaviour changes these sentences back.
- The README is shipped in the npm package; it changes on the next release without a changeset of its own.
