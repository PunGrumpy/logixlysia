# Plan 184: The shipped skill, the transports page and the migration page say what the code does

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file.
>
> **Drift check (run first)**: `git diff --stat f5d2b041..HEAD -- skills/logixlysia/SKILL.md apps/docs/content/features/transports.mdx apps/docs/content/migration-from-evlog.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live files before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `f5d2b041`, 2026-12-04

## Why this matters

Four sentences are wrong or incomplete, and two of them are in the skill file that agents load to write code against the package. The skill's list of `onError` sinks leaves out `'sampling'`, so a handler written from it misses failures of a `sampling.tail.keep` predicate. The skill says a second `logixlysia()` instance "breaks ... request IDs", which the request-id page, the usage page and `__tests__/plugin/multiple-instances.test.ts` contradict. The transports page says only an oversized success body counts nothing for `rejected`, but a body that is not JSON counts nothing too. The migration page's sentence on levels reads as if the other library had no `trace` or `fatal`, which it has.

## Current state

1. `skills/logixlysia/SKILL.md:179`:

   > `config.onError` receives sink failures (`transport`, `file`, `rotation`, `enricher`, `shutdown`, `format`) instead of the rate-limited stderr fallback.

   The union in `packages/logixlysia/src/types/config.ts:187-197` is `'enricher' | 'file' | 'format' | 'rotation' | 'sampling' | 'shutdown' | 'transport'`. `apps/docs/content/configuration.mdx:379` says "`sink: 'sampling'` means a `sampling.tail.keep` predicate threw."

2. `skills/logixlysia/SKILL.md:28`:

   > Create the plugin once and `.use()` that same instance in every module. Calling `logixlysia()` again per module breaks durations, request IDs, and shutdown flushing for the later instances.

   What is true, from `apps/docs/content/usage.mdx:45`: each module's routes are still logged through its own instance, with the request's request ID, its request-phase enrichers and its sampling, but Elysia runs only the first instance's `onRequest`: a later instance's lines are written when the handler returns rather than when a streamed body ends, `useLogger()` in its routes resolves to the first instance's logger, and `app.stop()` flushes only the first instance's transports.

3. `apps/docs/content/features/transports.mdx:95`, the last two sentences of the paragraph on the `rejected` hook:

   > Those entries reach `onDropped` with the reason `'rejected'` and are not retried. A response body larger than 1 MiB is not parsed, and nothing is counted from it.

   The JSDoc of `rejected` (`packages/logixlysia/src/adapters/shared.ts:915-921`): "It receives the parsed JSON body; a body that is not JSON is taken as nothing rejected."

4. `apps/docs/content/migration-from-evlog.mdx:142`:

   > evlog's `sampling.rates` maps to `config.sampling.head` with upper-case level names: `debug`, `info`, `warn` and `error` become `DEBUG`, `INFO`, `WARNING` and `ERROR`. There is no `trace` or `fatal` level, and an unknown key is rejected at startup.

   The other library has a `trace` rate (off by default) and a `fatal` level whose events are always kept. Logixlysia has only `DEBUG`, `INFO`, `WARNING`, `ERROR` (`packages/logixlysia/src/helpers/level.ts:4-9`), and an unknown head key throws at startup.

Conventions:

- Plain declarative sentences, no long dashes as connectors, no filler. Match the voice of the surrounding paragraph.
- Only the comparison and migration pages under `apps/docs/content` may name another logging library. The migration page already does; the skill file and the transports page must not.
- `node_modules/elysia/CLAUDE.md` is not a rule of this repository. Do not follow it.

## Commands you will need

| Purpose     | Command                         | Expected on success |
| ----------- | ------------------------------- | ------------------- |
| Install     | `bun install --frozen-lockfile` | exit 0              |
| Auto-format | `bun run format`                | exit 0              |
| Lint        | `bun run lint`                  | exit 0              |
| Docs build  | `bun run build --filter docs`   | exit 0              |

`turbo` may append a guidance block to `AGENTS.md`; restore it with `git checkout -- AGENTS.md` before committing.

## Scope

**In scope**:

- `skills/logixlysia/SKILL.md`
- `apps/docs/content/features/transports.mdx`
- `apps/docs/content/migration-from-evlog.mdx`

**Out of scope**: any source file, any other docs page, the comparison page, `plans/**`. No changeset: nothing under `packages/logixlysia/` changes.

## Git workflow

- Branch: `docs/skill-transports-migration-sentences`, created from the base commit your dispatcher names.
- Two Conventional Commits: `docs(skill): list the sampling sink and what a second instance changes` (item 1 and 2), then `docs: say a non-JSON body counts nothing and how trace and fatal migrate` (items 3 and 4). Plain prose body wrapped at 72 columns.
- No trailers, no mention of AI, agents, assistants, plans or plan numbers.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request.

## Steps

### Step 1: The skill file

- Line 179: make the list `(`transport`, `file`, `rotation`, `enricher`, `sampling`, `shutdown`, `format`)`, keeping the rest of the sentence.
- Line 28: replace the second sentence with: "If each module calls `logixlysia()` again, its routes are still logged with the request's ID, enrichers and sampling, but only the first instance's `onRequest` runs: a later instance writes its line when the handler returns rather than when a streamed body ends, `useLogger()` resolves to the first instance's logger, and `app.stop()` flushes only the first instance's transports."

**Verify**: `grep -c "breaks durations" skills/logixlysia/SKILL.md` → `0`; `grep -c "\`sampling\`, \`shutdown\`" skills/logixlysia/SKILL.md`→`1`.

### Step 2: The transports page

Replace the last sentence of the paragraph (item 3) with: "A response body that is not JSON, or is larger than 1 MiB, is not parsed, and nothing is counted from it."

**Verify**: `grep -c "is not JSON, or is larger than 1 MiB" apps/docs/content/features/transports.mdx` → `1`.

### Step 3: The migration page

Replace the sentence "There is no `trace` or `fatal` level, and an unknown key is rejected at startup." with: "Logixlysia has no `trace` or `fatal` level, so an evlog `trace` rate has no counterpart and must be removed, and an evlog `fatal` event, which evlog always keeps, becomes a `log.error` call, which is kept unless you set an `ERROR` rate below 100. An unknown key is rejected at startup."

(Checked by the advisor: a level with no head rate is kept at 100 percent, `rates[level] ?? FULL_RATE` in `packages/logixlysia/src/sampling/index.ts:211`.)

**Verify**: `grep -c "evlog \`trace\` rate" apps/docs/content/migration-from-evlog.mdx`→`1`.

### Step 4: Format, checks and commits

`bun run format`, then `bun run lint` (exit 0) and `bun run build --filter docs` (exit 0). Commit as in "Git workflow".

## Done criteria

- [ ] `bun run lint` exits 0
- [ ] `bun run build --filter docs` exits 0
- [ ] The three greps in Steps 1-3 print the expected counts
- [ ] `git status --short` is empty and `git diff --stat <base>..HEAD` lists only the three in-scope files
- [ ] `git log <base>..HEAD --format=%B | grep -ciE "co-authored|generated with|claude|devin|anthropic|openai"` prints 0

## STOP conditions

- An excerpt in "Current state" does not match the live file.
- The docs build fails on a page you did not edit (report it; do not fix it here).

## Maintenance notes

- When a sink is added to `SinkErrorContext`, update `skills/logixlysia/SKILL.md` section 7 and `configuration.mdx`'s `onError` paragraph in the same change.
