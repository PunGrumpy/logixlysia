# Plan 247: The docs check names every export and resolves every link

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- apps/docs/scripts apps/docs/package.json turbo.json skills/logixlysia/SKILL.md packages/logixlysia/__tests__/api/__snapshots__/surface.test.ts.snap` If any of these files changed since this plan was written, compare the "Current state" excerpts against the live files before proceeding; on a mismatch, treat it as a STOP condition. Changes elsewhere under `apps/docs/content`, `apps/docs/components/home` or `packages/logixlysia/README.md` are expected (other docs fixes land in parallel) and only change the link count.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

The agent skill users install (`skills/logixlysia/SKILL.md`) says in its first lines "Keep this file in sync with `packages/logixlysia/package.json#exports`", and nothing enforces it: at the base commit the skill never names 17 of the 35 exported functions, among them the AI SDK middleware, the OpenTelemetry enricher and six of the nine adapter factories. An agent that reads the skill writes its own adapter instead of importing the one that exists. Links have the same gap: 201 internal links and anchors in the pages, the README, the skill and the home page components all resolve today, but no CI step checks them, so a renamed heading or page breaks them silently. This plan adds one script to the existing docs typecheck task that fails when an export is missing from the skill or from every page, or when a link or anchor does not resolve, and then adds the skill table that makes it pass.

## Current state

Line numbers are at commit `8d8c7fa`.

- `apps/docs/package.json:12`: `"typecheck": "tsc --noEmit && bun scripts/typecheck-snippets.ts",`. This is the `docs#typecheck` task that root `bun run typecheck` (turbo) and CI run.
- `apps/docs/scripts/typecheck-snippets.ts` (490 lines): the existing snippet checker. Copy its style: imports at lines 1-3 (`node:fs/promises`, `node:path`, `bun`'s `Glob`), path constants at 13-19 (`DOCS_DIR = path.resolve(import.meta.dir, '..')`, `REPO_DIR = path.resolve(DOCS_DIR, '../..')`, `CONTENT_DIR`), regular expressions as top-level `const`s with the `u` flag (lines 21-38), a closing summary line and `process.exit(failed ? 1 : 0)` (lines 483-490).
- `apps/docs/tsconfig.json`: strict, `"moduleResolution": "Bundler"`, `"resolveJsonModule": true`, no `include` list, so `tsc --noEmit` checks every `.ts` file under `apps/docs`, including new scripts.
- `turbo.json:20-27`:

  ```json
  "docs#typecheck": {
    "dependsOn": ["^build", "^typecheck"],
    "inputs": [
      "$TURBO_DEFAULT$",
      "$TURBO_ROOT$/packages/logixlysia/src/**",
      "$TURBO_ROOT$/README.md",
      "$TURBO_ROOT$/skills/logixlysia/SKILL.md"
    ]
  },
  ```

  `$TURBO_DEFAULT$` is every git-tracked file inside `apps/docs`, so the `.astro` components under `apps/docs/components` and `apps/docs/pages` are inputs already. Two inputs the new check reads are missing: the API surface snapshot, which lives outside `apps/docs`, and `packages/logixlysia/README.md`. The root `README.md` is a symbolic link to `packages/logixlysia/README.md` (`git ls-files -s README.md` shows mode `120000`); git hashes a link by its target path, not the target's content, so an edit to the README may not change the task's hash.

- `packages/logixlysia/__tests__/api/__snapshots__/surface.test.ts.snap`: the published API surface, written by `__tests__/api/surface.test.ts`. Format (lines 3-77): one JSON-like object, each key a subpath with two-space indent and each export name a string with four-space indent and a trailing comma:

  ```
  exports[`published API surface every exports subpath resolves and its named exports match the snapshot 1`] = `
  {
    ".": [
      "HttpError",
      "createLogger",
      ...
    ],
    "./ai": [
      "aiMiddleware",
      "mergeAIMetrics",
    ],
  ```

  It has 17 subpaths and 35 distinct names besides `default`.

- `skills/logixlysia/SKILL.md:8`: `Keep this file in sync with \`packages/logixlysia/package.json#exports\`.`Lines 10-12 are the intro paragraph and a`---`rule, then`## 1. Installation and Basic Setup`at line 14. Line 205 lists the destination subpaths without their factory names. Section 13 (lines 405-433) shows only`injectTraceContext`and the three-argument`mergeAIMetrics`.
- `apps/docs/content/api-reference.mdx:92`: "**Also exported:** `createPluginLogger`, `createWsHandlerWrapper`, `getOrCreateRequestId`, `resolveRequestIdConfig` and `resolveSampling` are the building blocks the plugin is assembled from. They may change between minor versions." These five are the only names that are internal by intent.
- Docs routes: `apps/docs/content/<page>.mdx` is served at `/docs/<page>` (for example `features/presets.mdx` at `/docs/features/presets`). Anchors are heading ids made by `github-slugger` (Blume depends on it). No page pins a custom anchor and no page uses a relative link at this commit.
- Link forms in use: Markdown `[text](/docs/page#anchor)` and `[text](#anchor)` in `.mdx`; `[text](https://logixlysia.vercel.app/docs/page#anchor)` in the README; `href="/docs/..."` and `href: '/docs/...'` in `.astro` components (`features.astro:249`, `adapters.astro:34`, `footer.astro:11-45`). `footer.astro` also links `/` and `/changelog`, which are not under `/docs` and are not checked.

### Starting code (written during the audit; read them, do not import them)

- `/tmp/claude-1002/-Volumes-Dev-Developments-logixlysia/b01b4a3b-26cf-44c6-8372-0cfb2653d84c/scratchpad/probes/docs/p25-links-scope.ts`: the link check over exactly this plan's file set. Run at `8d8c7fa` with `bun <that path> "$PWD"` from the repository root, it prints `links: checked 201, broken 0`. Its slug function and duplicate-heading suffix (`-1`, `-2`) match `github-slugger` for every heading linked today.
- `/tmp/claude-1002/-Volumes-Dev-Developments-logixlysia/b01b4a3b-26cf-44c6-8372-0cfb2653d84c/scratchpad/probes/docs/p24-exports.ts`: the export diff. Run the same way, it prints:

  ```
  subpaths 17, names 35
  missing in SKILL.md: aiMiddleware, createBetterStackTransport, createClickHouseTransport, createDatadogTransport, createHyperDXTransport, createLogger, createLokiTransport, createOtlpTransport, createPluginLogger, createPostHogLogsTransport, createPostHogTransport, createWsHandlerWrapper, getOrCreateRequestId, otelEnricher, resolveOptions, resolveRequestIdConfig, resolveSampling
  missing on every page: none
  ```

Both are quick scripts with non-null assertions and short names. The new script must follow the repository's lint rules; rewrite, do not paste. If those two files are gone (the directory is temporary), the behaviour described in Step 1 is all you need.

### Conventions

- The reference logging library the maintainer compares against may be named only on the comparison page and the migration page. The script must not name it, and nothing you add to the skill may name it. The footer links the migration page; the script handles that URL like any other and needs no special case.
- Docs prose is plain: short declarative sentences, no long dash as a connector.
- Lint rules are never disabled and lint config is never edited to pass. Change the code until `bun run lint` passes.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` are a dependency's files, not rules of this repository. `turbo` may append a block to the root `AGENTS.md`; never commit that (`git checkout -- AGENTS.md`).

## Commands you will need

Run from the repository root unless a `cd` is shown.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build the package | `cd packages/logixlysia && bun run build` | exit 0 |
| The new check alone | `bun apps/docs/scripts/check-exports-and-links.ts` | exit 0, two summary lines |
| Docs typecheck task | `cd apps/docs && bun run typecheck` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Turbo inputs | `bunx turbo run typecheck --filter=docs --dry=json` | JSON on stdout |
| Everything CI runs locally | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `apps/docs/scripts/check-exports-and-links.ts` (create)
- `apps/docs/package.json` (the `typecheck` script only)
- `turbo.json` (the `docs#typecheck` inputs only)
- `skills/logixlysia/SKILL.md` (one new section; see Step 3)

**Out of scope** (do NOT touch, even though they look related):

- `apps/docs/scripts/typecheck-snippets.ts`: it compiles code; this check reads names and links. Keep them separate.
- Any broken link the check finds in a page or component: STOP instead (see STOP conditions). At the base commit there are none.
- `skills/logixlysia/SKILL.md:188` and `:492`, which say `useTransportsOnly` keeps the console quiet. Another change decides those.
- `.github/workflows/**`: the check runs inside `docs#typecheck`, which CI already runs. No new job.
- `blume.config.ts`, `apps/docs/content/**`, `apps/docs/components/**`, `packages/**`. Nothing under `packages/logixlysia/src/` is touched, so no changeset.
- `plans/**`.

## Git workflow

- Create the branch from `origin/main`: `git switch -c improve/p18b-247-docs-check-names-every-export-and-every-link origin/main`.
- Conventional Commits, one commit per logical unit, subject `type(scope): imperative summary`, lower-case after the colon, body in plain prose saying why. Example subject from this repo: `docs: list what autoRedact masks and map the PostHog drain to the Logs transport`.
- No attribution trailers of any kind: no `Co-Authored-By`, no `Signed-off-by`, no "Generated with" line. No mention of AI, agents, assistants, plans or plan numbers in any commit, file or comment.
- If signing hangs or fails, commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request. The advisor does both.
- Every commit must pass `bun run check`, so the skill table is committed before the check that needs it (Step 5).

## Steps

### Step 0: Baseline

`bun install --frozen-lockfile`, then `cd packages/logixlysia && bun run build`, then `cd apps/docs && bun run typecheck`.

**Verify**: all three exit 0; the last prints `checked 278 blocks, skipped 32, expected-errors 1, 0 unexpected errors` (block counts may differ by a few if pages changed since `8d8c7fa`; `0 unexpected errors` is what matters).

### Step 1: Write the check

Create `apps/docs/scripts/check-exports-and-links.ts`. Open it with a comment of two or three lines that says why it exists (the skill and the pages drifted from the exports, and links were checked by nobody), in the voice of the comment at the top of `typecheck-snippets.ts`. It does two things and prints one summary line for each.

**A. Exports.**

1. Read `packages/logixlysia/__tests__/api/__snapshots__/surface.test.ts.snap`. A line matching `^ {2}"(\.[^"]*)": \[` starts a subpath; each following line matching `^ {4}"([^"]+)",$` is an export name of it. Build a map from subpath to names.
2. Skip the name `default`: it is the default export of `.`, and pages and skill name it `logixlysia`, which `.` also exports by that name.
3. Declare the allow-list as a top-level constant, each entry with its reason:

   ```ts
   // Exported for advanced assembly; api-reference.mdx says they may change
   // between minor versions, so the skill does not teach them. A docs page
   // must still name each one.
   const NOT_IN_SKILL: Record<string, string> = {
     createPluginLogger:
       'building block of the plugin; may change between minor versions',
     createWsHandlerWrapper:
       'building block of the plugin; may change between minor versions',
     getOrCreateRequestId:
       'building block of the plugin; may change between minor versions',
     resolveRequestIdConfig:
       'building block of the plugin; may change between minor versions',
     resolveSampling:
       'building block of the plugin; may change between minor versions'
   }
   ```

4. A name "appears" in a text when it occurs with no identifier character (`[A-Za-z0-9_$]`) directly before or after it.
5. For every name: if it is not in `NOT_IN_SKILL` and does not appear in `skills/logixlysia/SKILL.md`, report `skills/logixlysia/SKILL.md does not name <name> (<module>)`, where `<module>` is `logixlysia` for `.` and `logixlysia/<subpath without ./>` otherwise (the first subpath that exports it). If it appears in no `.mdx` file under `apps/docs/content`, report `no page under apps/docs/content names <name> (<module>)`.
6. For every subpath other than `.`: if `logixlysia/<subpath>` does not appear in the skill, report `skills/logixlysia/SKILL.md does not name the subpath logixlysia/<subpath>`.
7. For every key of `NOT_IN_SKILL` that is not in the snapshot, report `NOT_IN_SKILL lists <name>, which is no longer exported`.
8. Print `exports: checked <names> names in <subpaths> subpaths, <problems> missing`.

**B. Links.**

1. Files: every `apps/docs/content/**/*.mdx`, `README.md`, `skills/logixlysia/SKILL.md`, every `apps/docs/components/home/*.astro` and every `apps/docs/pages/*.astro`. Report paths relative to the repository root.
2. In `.md` and `.mdx` files, ignore lines inside fenced code blocks (a line starting, after optional spaces, with three backticks toggles the fence). Find Markdown link targets `](target)` where the target is `/docs/<page>`, `https://logixlysia.vercel.app/docs/<page>`, either with an optional `#anchor`, or a bare `#anchor`. A bare `#anchor` is checked only in `.mdx` files, against the same page.
3. In `.astro` files, find `href="<target>"`, `href='<target>'` and `href: '<target>'` where the target starts with `/docs/` or `https://logixlysia.vercel.app/docs/`. Ignore every other `href`.
4. A page resolves when `apps/docs/content/<page>.mdx` exists (strip a trailing `/`). Otherwise report `<file>:<line> no page: <target as written>`.
5. An anchor resolves when it is one of the target page's heading ids. Read the page's lines outside fenced code; for each line matching `^#{1,6}\s+(.*)$`, the id is the heading text trimmed, lower-cased, with HTML tags removed, the characters `` ` `` `*` `_` `~` removed, every character that is not a letter, a digit, whitespace or `-` removed (use the `\p{L}` and `\p{N}` Unicode classes), and each whitespace character replaced by `-`. The second heading with the same id gets `-1` appended, the third `-2`, and so on. Otherwise report `<file>:<line> no anchor: <target as written>`.
6. Print `links: checked <count>, broken <count>`.

Print every problem line before the two summary lines. Exit 1 if there is any problem, 0 otherwise. Keep regular expressions as top-level constants with the `u` flag, and avoid non-null assertions.

**Verify**: `bun apps/docs/scripts/check-exports-and-links.ts; echo "exit $?"` prints exactly these twelve problem lines (in any order), then the two summary lines, then `exit 1`:

```
skills/logixlysia/SKILL.md does not name createLogger (logixlysia)
skills/logixlysia/SKILL.md does not name resolveOptions (logixlysia)
skills/logixlysia/SKILL.md does not name aiMiddleware (logixlysia/ai)
skills/logixlysia/SKILL.md does not name createBetterStackTransport (logixlysia/better-stack)
skills/logixlysia/SKILL.md does not name createClickHouseTransport (logixlysia/clickhouse)
skills/logixlysia/SKILL.md does not name createDatadogTransport (logixlysia/datadog)
skills/logixlysia/SKILL.md does not name createHyperDXTransport (logixlysia/hyperdx)
skills/logixlysia/SKILL.md does not name createLokiTransport (logixlysia/loki)
skills/logixlysia/SKILL.md does not name otelEnricher (logixlysia/otel)
skills/logixlysia/SKILL.md does not name createOtlpTransport (logixlysia/otlp)
skills/logixlysia/SKILL.md does not name createPostHogLogsTransport (logixlysia/posthog)
skills/logixlysia/SKILL.md does not name createPostHogTransport (logixlysia/posthog)
links: checked 201, broken 0
exports: checked 35 names in 17 subpaths, 12 missing
exit 1
```

The link count is 201 at `8d8c7fa`; if other docs fixes merged since, it can be a few higher, with `broken 0`. These twelve lines are the twelve names the audit found (the seventeen of `p24-exports.ts` minus the five on the allow-list). Do not commit yet.

### Step 2: Run the negative tests by hand

Each test breaks one thing, runs the check, and reverts. None is committed.

1. Broken page link. In `apps/docs/components/home/footer.astro:43`, change `href: '/docs/faq'` to `href: '/docs/faqx'`. Run `bun apps/docs/scripts/check-exports-and-links.ts | grep -E "faqx|^links:"`. Expected:

   ```
   apps/docs/components/home/footer.astro:43 no page: /docs/faqx
   links: checked 201, broken 1
   ```

   Revert: `git checkout -- apps/docs/components/home/footer.astro`.

2. Broken anchor. In `packages/logixlysia/README.md:119`, change `configuration#waituntil` to `configuration#waituntilx`. Run `bun apps/docs/scripts/check-exports-and-links.ts | grep -E "waituntilx|^links:"`. Expected:

   ```
   README.md:119 no anchor: https://logixlysia.vercel.app/docs/configuration#waituntilx
   links: checked 201, broken 1
   ```

   Revert: `git checkout -- packages/logixlysia/README.md`.

The third test, a removed export name, runs in Step 4, once the skill names every export.

**Verify**: `git status --short` shows only `?? apps/docs/scripts/check-exports-and-links.ts`.

### Step 3: Add the export table to the skill

In `skills/logixlysia/SKILL.md`, insert this section between the intro paragraph (line 10) and the `---` rule (line 12), with one blank line before and after it:

```markdown
## Exports by subpath

Import each name from the subpath in its row.

| Import from | Exports | What they are for |
| --- | --- | --- |
| `logixlysia` | `logixlysia` (also the default export), `createLogger`, `flushLogixlysia`, `HttpError`, `isHttpErrorPayload`, `resolveOptions`, `useLogger` | The plugin, a logger outside the plugin, flushing before exit, structured HTTP errors, and option validation |
| `logixlysia/errors` | `HttpError`, `isHttpErrorPayload` | The structured errors alone, without the plugin |
| `logixlysia/ai` | `aiMiddleware`, `mergeAIMetrics` | AI SDK middleware that records usage on the request's log, or a manual merge of the metrics |
| `logixlysia/otel` | `otelEnricher`, `injectTraceContext` | The active OpenTelemetry span's ids on every request, as an enricher or a call in `onRequest` |
| `logixlysia/enrichers` | `traceparentEnricher`, `userAgentEnricher`, `geoEnricher`, `sizeEnricher`, `deploymentEnricher` | Fields added to every request |
| `logixlysia/axiom` | `createAxiomTransport` | Axiom |
| `logixlysia/better-stack` | `createBetterStackTransport` | Better Stack |
| `logixlysia/clickhouse` | `createClickHouseTransport` | ClickHouse |
| `logixlysia/datadog` | `createDatadogTransport` | Datadog |
| `logixlysia/hyperdx` | `createHyperDXTransport` | HyperDX |
| `logixlysia/loki` | `createLokiTransport` | Grafana Loki |
| `logixlysia/otlp` | `createOtlpTransport` | Any OpenTelemetry backend over OTLP/HTTP |
| `logixlysia/posthog` | `createPostHogLogsTransport`, `createPostHogTransport` | PostHog Logs, or PostHog events |
| `logixlysia/sentry` | `createSentryTransport` | Sentry |
| `logixlysia/http` | `createHttpTransport`, `entryText` | The batching, retrying core of the adapters, for a backend of your own |
| `logixlysia/desertant` | `withRedaction` | Neural redaction in front of a transport |
| `logixlysia/testing` | `createMemoryTransport` | Records in memory, for asserting on logs in tests |
```

Do not change line 8 or any other section.

**Verify**:

- `bun apps/docs/scripts/check-exports-and-links.ts; echo "exit $?"` prints `links: checked 201, broken 0`, `exports: checked 35 names in 17 subpaths, 0 missing`, `exit 0`, and no problem line.
- `cd apps/docs && bun run typecheck` exits 0 (the skill's `ts` blocks still compile).
- `grep -c "createPostHogLogsTransport" skills/logixlysia/SKILL.md` prints at least `1`.

Commit: `docs(skill): list every export by subpath` (only `skills/logixlysia/SKILL.md`).

### Step 4: Run the check inside the docs typecheck task

1. `apps/docs/package.json`, the `typecheck` script becomes `"tsc --noEmit && bun scripts/typecheck-snippets.ts && bun scripts/check-exports-and-links.ts"`.
2. `turbo.json`, add two entries to the `docs#typecheck` `inputs`, after `"$TURBO_ROOT$/README.md"`: `"$TURBO_ROOT$/packages/logixlysia/README.md"` and `"$TURBO_ROOT$/packages/logixlysia/__tests__/api/__snapshots__/surface.test.ts.snap"`. Do not add the `.astro` files: `$TURBO_DEFAULT$` already covers them.

**Verify**:

- `cd apps/docs && bun run typecheck` exits 0 and its last two lines are the `links:` and `exports:` summaries.
- `bunx turbo run typecheck --filter=docs --dry=json > /tmp/logixlysia-247-dry.json; grep -c "surface.test.ts.snap" /tmp/logixlysia-247-dry.json` prints at least `1`, and `grep -c "components/home/demo.astro" /tmp/logixlysia-247-dry.json` prints at least `1`.
- Negative test 3, removed export name: in the table you added in Step 3, delete `` `createClickHouseTransport` `` from the `logixlysia/clickhouse` row (leave the cell empty). Run `cd apps/docs && bun run typecheck; echo "exit $?"`. Expected among the last lines:

  ```
  skills/logixlysia/SKILL.md does not name createClickHouseTransport (logixlysia/clickhouse)
  links: checked 201, broken 0
  exports: checked 35 names in 17 subpaths, 1 missing
  exit 1
  ```

  Revert: `git checkout -- skills/logixlysia/SKILL.md`.

### Step 5: Commit the check and run everything

Run `bun run format`, then `bun run lint` (exit 0; fix the script, never the lint config). Commit `apps/docs/scripts/check-exports-and-links.ts`, `apps/docs/package.json` and `turbo.json` together: `chore(docs): check that every export is named and every docs link resolves`. In the body, say what the check reads, that it runs in the docs typecheck task so CI needs no new job, and why the two turbo inputs were added.

**Verify**: `bun run check` exits 0. Run `git checkout -- AGENTS.md` if `turbo` touched it. `git status --short` is empty.

## Test plan

- The check is a script, not a unit under test. Its tests are the three negative runs (Step 2 twice, Step 4 once), each with exact expected output, plus the positive runs in Steps 1, 3 and 4. Put the output of all six in your report.
- `bun run check` runs it through turbo, which is how CI runs it.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun apps/docs/scripts/check-exports-and-links.ts` exits 0 and prints `broken 0` and `0 missing`
- [ ] `grep -c "check-exports-and-links.ts" apps/docs/package.json` prints `1`
- [ ] `grep -c "surface.test.ts.snap" turbo.json` prints `1` and `grep -c "packages/logixlysia/README.md" turbo.json` prints `1`
- [ ] `grep -c "^## Exports by subpath" skills/logixlysia/SKILL.md` prints `1`
- [ ] `grep -c "NOT_IN_SKILL" apps/docs/scripts/check-exports-and-links.ts` prints at least `2` and the allow-list has exactly five keys
- [ ] the three negative tests produced the expected output and were reverted (`git status --short` empty)
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists exactly the four in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer line and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- An excerpt in "Current state" does not match the file at that line.
- In Step 1 the check reports a broken link or anchor, or a name missing on every page. Report the lines; do not fix pages or components in this plan.
- In Step 1 the twelve skill lines differ from the list (a name more or fewer). The exports or the skill changed since `8d8c7fa`; report the difference.
- An anchor that renders on the site is reported missing, which means the slug rule in Step 1 B.5 differs from Blume's for that heading. Report the heading and the link; do not loosen the check.
- The turbo dry run in Step 4 has no `demo.astro` entry. Then `$TURBO_DEFAULT$` does not cover the components as this plan assumes; report it.
- `bun run lint` fails in the new script in a way you cannot fix without disabling a rule.

## Maintenance notes

- A new export changes the snapshot (`bun test -u` in `packages/logixlysia`), and the check then fails until the skill and a page name it. That is the point. Add to `NOT_IN_SKILL` only a name the docs call internal, with its reason.
- Blume ships `blume validate`, which checks page links and anchors inside `apps/docs/content`, but not the README, the skill or `.astro` components. If a later Blume release covers those, this script's link half can be replaced by it.
- The slug rule mirrors `github-slugger` for the headings in use. A heading with an emoji or an unusual symbol may slug differently; the STOP condition above covers the first such case.
- A reviewer should check that the script reads only files and the snapshot, runs no process, and needs no network.
