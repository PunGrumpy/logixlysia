# Plan 217: The README and the shipped skill are compiled in CI, and the skill documents the newer options

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat bada6148..HEAD -- apps/docs/scripts/typecheck-snippets.ts skills/logixlysia/SKILL.md README.md packages/logixlysia/README.md turbo.json apps/docs/content/features/enrichers.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx
- **Planned at**: commit `bada6148`, 2026-12-06

## Why this matters

Every TypeScript block on the docs site is compiled in CI against the package source, so a renamed option fails the build instead of a reader's code. Two documents that users copy from are outside that check: the root `README.md` (also published to npm as the package README) and `skills/logixlysia/SKILL.md`, the skill file that users install so their coding agent knows the library. An earlier change already had to fix a skill example that did not compile, after the fact. The skill also says nothing about `waitUntil`, `flushTimeoutMs`, `fileFormat` or `logRotation`, so an agent following it on a serverless platform never keeps the function alive for the last batch. And the README's feature list credits AI usage metrics to the OpenTelemetry page and leaves the deployment enricher out.

After this plan the checker compiles the README and the skill too, the skill covers those options, and the two README bullets are right.

## Current state

- `apps/docs/scripts/typecheck-snippets.ts` — the checker. It reads only the docs content:

  ```ts
  // apps/docs/scripts/typecheck-snippets.ts:11-16
  const DOCS_DIR = path.resolve(import.meta.dir, '..')
  const REPO_DIR = path.resolve(DOCS_DIR, '../..')
  const CONTENT_DIR = path.join(DOCS_DIR, 'content')
  const SNIPPETS_DIR = path.join(DOCS_DIR, '.snippets')
  const PACKAGE_SRC = path.join(REPO_DIR, 'packages/logixlysia/src')
  const TSC = path.join(REPO_DIR, 'node_modules/.bin/tsc')

  // apps/docs/scripts/typecheck-snippets.ts:360-369
  const pages = [...new Glob('**/*.mdx').scanSync(CONTENT_DIR)].toSorted()
  const sources = await Promise.all(
    pages.map(async page => ({
      page,
      source: await readFile(path.join(CONTENT_DIR, page), 'utf-8')
    }))
  )
  const blocks = sources.flatMap(({ page, source }) =>
    extractBlocks(page, source)
  )
  ```

  Read the whole file before changing it: how a block becomes a file under `.snippets`, the markers (`check=skip`, `check=expect-errors`, `check=config`), the auto-import list (`PRELUDE`, around lines 50-90), the global declarations for example helpers, and the rule that a block which has its own `import` line is a module and gets no auto-imports. The auto-import entry for `logixlysia/enrichers` lists `geoEnricher`, `sizeEnricher`, `traceparentEnricher`, `userAgentEnricher` and lacks `deploymentEnricher`; `apps/docs/content/features/enrichers.mdx:82` carries a manual import line because of that.

- Observed at this commit, with a copy of the checker pointed at the two files: 31 blocks, 7 errors, none of them an API error. They are example helpers the checker does not declare (`charge`, `loadRows`) and four skill blocks that start with a partial `import` list and then use `logixlysia` or `Elysia` without importing them (skill lines near 234, 284, 346, 372).
- `skills/logixlysia/SKILL.md` — sections `## 3. Configuration Options` (line 78), `## 7. Destinations` (180), `## 9. Enrichers` (271), `## 15. Background jobs` (443, which already shows `flushLogixlysia`). Its blocks are fenced as ` ```typescript `, where the docs use ` ```ts `. It never mentions `waitUntil`, `flushTimeoutMs`, `fileFormat`, `logRotation`.
- The options, from `packages/logixlysia/src/types/config.ts` (read the JSDoc there and on the docs pages before writing about them): `waitUntil?: (promise: Promise<void>) => void` — after each request's final line the plugin hands it a bounded flush of every transport and the file sink, so a serverless platform keeps the function alive (docs: `apps/docs/content/configuration.mdx`, search `waitUntil`); `flushTimeoutMs` — the bound on that flush and on the shutdown flush, default 5000; `fileFormat` — `'text'` or `'json'` lines in the log file; `logRotation` — `{ maxSize, interval, maxFiles, compress }` (docs: `features/log-rotation.mdx`).
- `README.md:120` — "**Enrichers**: add trace, user agent, geo, and size fields to every request." `README.md:124` — "**OpenTelemetry**: trace correlation and AI usage metrics on the access log. [Docs](https://logixlysia.vercel.app/docs/integrations/otel)". AI usage comes from `logixlysia/ai` (`src/ai.ts`, docs page `integrations/ai`), not from the OpenTelemetry entry. `deploymentEnricher` exists in `src/enrichers.ts`.
- `packages/logixlysia/README.md` is a byte-identical copy of the root `README.md` (`cmp README.md packages/logixlysia/README.md` prints nothing). Keep them identical.
- `turbo.json` — the task that runs the checker:

  ```json
  "docs#typecheck": {
    "dependsOn": ["^build", "^typecheck"],
    "inputs": ["$TURBO_DEFAULT$", "$TURBO_ROOT$/packages/logixlysia/src/**"]
  },
  ```

  The README and the skill are not inputs, so a change to them alone would be a cache hit and not re-checked.

Conventions that apply here:

- Lint is Ultracite (oxlint + oxfmt); it also formats code inside Markdown fences. Never add a lint suppression comment.
- Comments are rare. The checker's header comment explains why it exists; extend it by a clause if the scope changes, do not add narration.
- No file, commit or changeset may name another logging library.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` are a dependency's files, not rules of this repository. `turbo` may append a block to the root `AGENTS.md`; never commit that (`git checkout -- AGENTS.md`).
- Nothing under `packages/logixlysia/src` changes, so no changeset.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules` and no `dist/`: install and build first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build | `cd packages/logixlysia && bun run build` | exit 0, `dist/` written |
| One test file | `cd packages/logixlysia && bun test <file>` | all pass |
| Full tests | `cd packages/logixlysia && bun run build && bun test` | 0 fail (1714 pass at `bada6148`, plus the new ones) |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 (only when a plan touches `apps/docs/content`, the README or the skill) |

## Scope

**In scope** (the only files you should modify):

- `apps/docs/scripts/typecheck-snippets.ts`
- `skills/logixlysia/SKILL.md`
- `README.md` and `packages/logixlysia/README.md` (identical edits)
- `turbo.json` (the `docs#typecheck` inputs)
- `apps/docs/content/features/enrichers.mdx` (remove the manual import line that the auto-import now covers, only if the block still compiles without it)

**Out of scope** (do NOT touch, even though they look related):

- Anything under `packages/logixlysia/src` or `__tests__`.
- Other docs pages. `.github/**` (workflow files cannot be pushed from this run).
- Rewriting the skill. Add what is missing and make its blocks compile; keep its structure and voice.
- `plans/**`.

## Git workflow

- Work on the branch your worktree already has, reset to the base commit your dispatcher names. Do not rename it and do not run `git fetch`, `git pull` or `git push` (git over SSH does not work from this shell). The dispatcher pushes it as `chore/readme-and-skill-snippets-compiled`.
- Atomic Conventional Commits: one logical change with its tests per commit, the changeset and docs in the commit they belong to or in a last commit. Subject `type(scope): imperative summary`, lower-case after the colon; body in plain prose wrapped at 72 columns saying why. Example from this repo: `fix(loki): report a blocked push as a failed batch`.
- No trailers of any kind (no `Co-Authored-By`, no `Signed-off-by`, no `Generated with`), and no mention of AI, agents, assistants, plans or plan numbers in any commit, file or changeset.
- Commit with `git -c commit.gpgsign=false commit ...` (the signing agent does not answer here). Never edit git config.
- Do NOT open a pull request. Your dispatcher does.

## Steps

### Step 1: See the failures

Make the checker read the two extra files (Step 2) first, without fixing anything else, and run it.

**Verify**: `cd apps/docs && bun run typecheck` -> fails, listing errors in the skill (and none that is a wrong option name). Keep the list for your report.

### Step 2: Extend the checker

- Add `README.md` and `skills/logixlysia/SKILL.md` (paths from `REPO_DIR`) as extra sources next to the globbed pages. Give each a stable page name for error messages (`README.md`, `skills/logixlysia/SKILL.md`).
- Make block extraction accept a ` ```typescript ` fence as well as ` ```ts `, for these sources at least.
- Add `deploymentEnricher` to the `logixlysia/enrichers` auto-imports.
- Declare the example helpers the two files use (`charge`, `loadRows`) where the other example helpers are declared, with the loosest signature that makes the examples compile.

### Step 3: Make the skill and README blocks compile

For each remaining error, fix the document, not the checker: complete a partial import line so the block imports everything it uses, or mark a block that is a deliberate fragment with the same marker the docs use (`check=skip`) only when completing it would make the example worse. Prefer complete examples; a skipped block is not checked.

**Verify**: `cd apps/docs && bun run typecheck` -> exit 0. Then prove the check bites: temporarily rename one option in a skill block (for example `preset` to `presett`), run the command, see it fail on that block, and restore the file.

### Step 4: Fill the gaps

- Skill, section 3: add `flushTimeoutMs`, `fileFormat` and a `logRotation` example line to the configuration block, each with a short trailing comment in the block's existing style.
- Skill: add a short section after "Background jobs" (renumber nothing; use the next number) on serverless and shutdown: `waitUntil` with a compiling example, what `flushTimeoutMs` bounds, and that `flushLogixlysia` is for scripts and tests. Take the facts from the JSDoc and `configuration.mdx`.
- Skill, section 9: mention `deploymentEnricher` in the list of enrichers if it is not there.
- README (both copies): enrichers bullet "add trace, user agent, geo, size, and deployment fields to every request"; OpenTelemetry bullet "trace correlation on the access log" with the otel link, and a separate bullet "**AI usage**: token counts and timings from AI SDK calls on the request's log. [Docs](https://logixlysia.vercel.app/docs/integrations/ai)".

**Verify**: `cd apps/docs && bun run typecheck` -> exit 0. `cmp README.md packages/logixlysia/README.md` -> no output.

### Step 5: Cache inputs

Add `$TURBO_ROOT$/README.md` and `$TURBO_ROOT$/skills/logixlysia/SKILL.md` to the `docs#typecheck` inputs in `turbo.json`.

**Verify**: `bun run typecheck` from the root -> exit 0.

Commit as three commits: `chore(docs): compile the README and the skill's examples` (Steps 2, 3 and 5), `docs(skill): cover waitUntil, flush timeout, file format and rotation` (the skill part of Step 4), `docs(readme): credit AI usage to its own entry and list the deployment enricher` (the README part).

### Last step: full checks

Run `bun run format`, then `bun run lint` and `bun run typecheck`. Both exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- The checker is the test. Step 3 proves it fails on a wrong option in the skill.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `cd apps/docs && bun run typecheck` exits 0 and its output shows more blocks checked than before (report both counts)
- [ ] `grep -c "waitUntil" skills/logixlysia/SKILL.md` prints at least 2
- [ ] `cmp README.md packages/logixlysia/README.md` prints nothing
- [ ] `grep -n "README.md\|SKILL.md" turbo.json` shows both inputs
- [ ] `bun run lint` exits 0, `bun run typecheck` exits 0
- [ ] `git diff --name-only <base>..HEAD` lists only in-scope files, nothing under `packages/logixlysia/src` or `.changeset/`
- [ ] `git log --format=%B <base>..HEAD` contains no trailer and no mention of AI agents or plans (the product feature "AI usage" in the README is fine)

## STOP conditions

Stop and report back (do not improvise) if:

- Step 1 shows an error that is a real API mismatch (an option or export that does not exist). Report it; it is a finding of its own.
- Making a skill block compile would need a change under `packages/logixlysia/src`.
- The checker's structure makes extra sources impossible without rewriting how pages are named or cached.

## Maintenance notes

- A new example helper used in the README or the skill needs a declaration in the checker, as for the docs pages.
- The skill is installed into users' agents; keep its examples complete enough to paste.
