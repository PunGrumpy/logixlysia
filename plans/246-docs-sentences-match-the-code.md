# Plan 246: The docs sentences in ten places match the code

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- apps/docs/content/configuration.mdx apps/docs/content/features/formatting.mdx apps/docs/content/introduction.mdx apps/docs/content/usage.mdx apps/docs/content/api-reference.mdx apps/docs/content/contributing.mdx packages/logixlysia/README.md SECURITY_MODEL.md packages/logixlysia/src/utils/sanitize.ts packages/logixlysia/src/output/file.ts packages/logixlysia/src/config/resolve-options.ts` If any of these files changed since this plan was written, compare the "Current state" table against the live files before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

Ten places in the docs tell a reader something the code does not do. The one that costs the most: the configuration and formatting pages promise that piped stdout and log files "always get the whole string", but a text line cuts its message, and on stdout each context value, after 2048 characters. A user who ships long payloads to a collector through stdout loses data the docs said was kept. The others are smaller: the landing page files AI metrics under OpenTelemetry, rotation is said to trigger "by count", the Presets links point at the wrong page, the `dev` preset is said to turn on a banner and pretty console that are already on, the list of what `resolveOptions` rejects leaves out half of it, a sample tree on the formatting page leaves out the `error.at` row, the contributing page's source tree misses four entry files, and the security model omits the visible escaping of invisible characters. Each row below was checked against the source at the base commit, and the truncation and `resolveOptions` rows were run.

## Current state

Line numbers are at commit `8d8c7fa`. In the last column, a path that does not start with `packages/` or `apps/` is under `packages/logixlysia/src/` (for example `create-logger.ts` is `packages/logixlysia/src/logger/create-logger.ts`, `output/file.ts` is `packages/logixlysia/src/output/file.ts`).

`README.md` at the repository root is a symbolic link to `packages/logixlysia/README.md` (`git ls-files -s README.md` shows mode `120000`). Edit `packages/logixlysia/README.md`, never the link.

### The table

| # | File:line | The sentence today | The sentence to write | The code that proves it |
| --- | --- | --- | --- | --- |
| 1 | `apps/docs/content/configuration.mdx:311` | On a TTY, a string value longer than 200 characters is cut to 200 and ends in `` `… (<length> chars)` ``. Piped stdout, files and transports always get the whole string. | On a TTY, a string value longer than 200 characters is cut to 200 and ends in `` `… (<length> chars)` ``. A text line also cuts its message after 2048 characters and ends it in `…`, and on piped stdout it cuts each context value the same way. A text file line keeps its context whole. JSON lines and transports always get the whole string. | `packages/logixlysia/src/utils/sanitize.ts:48` (`sanitizeLogText(value, maxLength = 2048)`, cut at `:64-68`); the console message `create-logger.ts:741` and context values `create-logger.ts:437,449` use the default; the file message `output/file.ts:61` uses the default and the file context `output/file.ts:46` passes `Number.POSITIVE_INFINITY`. Run (see Step 1): stdout text message 2048 `M`, context 2048 `C`; file text message 2048 `M`, context 5000 `C`; JSON console and JSON file about 5000 each; transport 5000. |
| 2 | `apps/docs/content/features/formatting.mdx:109` | - On a TTY, a string value longer than 200 characters is cut to 200 and ends in `` `… (<length> chars)` ``. Piped stdout, files and transports get the whole string. | - On a TTY, a string value longer than 200 characters is cut to 200 and ends in `` `… (<length> chars)` ``. On piped stdout a text line cuts each value after 2048 characters and ends it in `…`. JSON lines and transports get the whole string. | Same as row 1. This bullet is about the context tree, which prints on the console only. |
| 3 | `apps/docs/content/features/formatting.mdx:159-160` (sample under "Console output tree under the line that ends in `Payment failed`") | `  ├─ orderId  ord_123` followed directly by `  ├─ error.why  Card declined by issuer due to insufficient funds.` | Insert one line between them: `  ├─ error.at  src/routes/checkout.ts:12:9` | `create-logger.ts:635-638` pushes `error.at` after the `error` row and before `error.code`/`why`/`fix`/`link` (`:639-651`). The page itself says so at `formatting.mdx:138`. Run: real output has `├─ error.at  <file>:<line>:<col>` between `orderId` and `error.why`. |
| 4 | `apps/docs/content/introduction.mdx:21` | - \*\*OpenTelemetry\*\*: trace correlation and AI usage metrics on the access log. [Learn more](/docs/integrations/otel) | Two bullets: `- **OpenTelemetry**: trace correlation on the access log. [Learn more](/docs/integrations/otel)` and, on the next line, `- **AI usage**: token counts and timings from AI SDK calls on the request's log. [Learn more](/docs/integrations/ai)` | AI metrics come from `logixlysia/ai` (`packages/logixlysia/src/ai.ts:266`, `aiMiddleware`), documented at `apps/docs/content/integrations/ai.mdx`. `integrations/otel.mdx` never mentions them. `packages/logixlysia/README.md:125-126` already splits them this way. |
| 5 | `apps/docs/content/introduction.mdx:14` and `packages/logixlysia/README.md:117` | - \*\*File logging\*\*: writes to disk with rotation by size, age, or count. | - \*\*File logging\*\*: writes to disk, rotates by size or age, and keeps rotated files by count or age. (Keep each line's existing link text and URL after the sentence.) | Rotation triggers are `maxSize` and `interval` (`packages/logixlysia/src/types/config.ts:57,66`); `maxFiles` is retention, a count or an age (`types/config.ts:62`; `output/rotation-manager.ts:152`, `retention: { type: 'count' \| 'time' ... }`). |
| 6 | `apps/docs/content/introduction.mdx:13` and `packages/logixlysia/README.md:116` | - \*\*Presets\*\*: `dev`, `prod`, and `json` output. [Learn more](/docs/configuration) (README: `[Docs](https://logixlysia.vercel.app/docs/configuration)`) | Same sentence, link changed to `/docs/features/presets` (README: `https://logixlysia.vercel.app/docs/features/presets`). | The presets page is `apps/docs/content/features/presets.mdx`. `configuration.mdx` has no presets section. |
| 7 | `apps/docs/content/usage.mdx:80` | `logixlysia({ preset: 'dev' }) // pretty console + banner` | `logixlysia({ preset: 'dev' }) // the defaults, plus a pretty-printed store.pino` | `packages/logixlysia/src/config/resolve-options.ts:492-500`: `dev` sets `pino.prettyPrint: true`, `showContextTree: true`, `showStartupMessage: true`, `startupMessageFormat: 'banner'`, `useColors: true`. All but the first are already the defaults (`extensions/index.ts:10,24`; `create-logger.ts:87`, `useColors ?? true`). |
| 8 | `apps/docs/content/api-reference.mdx:86` | ... It throws where the plugin would: an unknown preset, or an invalid rotation, sampling, threshold, `logFilter`, `redactKeys`, `customLogFormat` or output setting. | ... It throws where the plugin would: an unknown preset; an invalid rotation, sampling, `customLogFormat`, `timestamp`, `consoleFormat`, `fileFormat`, threshold, `logFilter`, transport, `flushTimeoutMs`, `waitUntil`, enricher, `requestId`, `redactKeys` or `redactPatterns` setting; `useTransportsOnly` with no transport; or an `autoRedact`, `logFilePath`, `onError` or `useAsyncLocalStorage` of the wrong type. (Keep the first sentence of the paragraph as it is.) | `resolve-options.ts:569-592` calls `validateLogRotation`, `validateSampling`, `validateFormatting` (`:185`, covers `customLogFormat`, `timestamp`, `consoleFormat`, `fileFormat`, thresholds), `validateLogFilter`, `validateOutput` (`:369`, covers transports, `useTransportsOnly` without transports, `flushTimeoutMs`, `waitUntil`), `validateEnrichers`, `validateRequestId`, `validateRedactKeys`, `validateOptionTypes` (`OPTION_TYPES` at `:550-555`), then `normalizeRedactPatterns` (`REDACT_PATTERNS_ERROR` at `:440`). Run: each of these throws (see Step 1). |
| 9 | `apps/docs/content/contributing.mdx:60-65` (the `src/` tree) | `├── ai.ts`, `├── errors.ts`, `├── index.ts`, `├── interfaces.ts`, `├── otel.ts`, `└── axiom.ts …` | Add four lines in this order, aligned to the existing `#` column: `├── desertant.ts   # Neural redaction (withRedaction)` after `ai.ts`; `├── enrichers.ts   # Built-in enrichers` after it; `├── http.ts        # createHttpTransport for a custom HTTP backend` after `errors.ts`; `├── testing.ts     # In-memory transport for tests` after `otel.ts`. | `ls packages/logixlysia/src/*.ts` lists `desertant.ts`, `enrichers.ts`, `http.ts` and `testing.ts`, each a published subpath in `packages/logixlysia/package.json#exports`. |
| 10 | `SECURITY_MODEL.md:45` | - Line breaks and tabs in request-controlled text are escaped and other control characters, including the escape that starts an ANSI sequence, are removed before a text sink prints it (`sanitizeLogText`). | - Before a text sink prints request-controlled text (`sanitizeLogText`), line breaks and tabs are escaped. The line and paragraph separators (U+2028, U+2029), the bidirectional controls, the zero-width space, the word joiner, the byte order mark and the Arabic letter mark are written as visible `\uXXXX` escapes. Other control characters, including the escape that starts an ANSI sequence, are removed. | `packages/logixlysia/src/utils/sanitize.ts:6-33` (`isInvisibleCodePoint`, `escapeCodePoint`) and `:48-62`. Run: a message with ESC, BEL and U+202E prints `ctl:[31mredbell‮end` (ESC and BEL removed, U+202E escaped). |

Rows 5 and 6 each cover the same line in two files. The README file is the target of the root symbolic link.

### Out of scope on purpose: the console-silencing sentences

These lines say that `useTransportsOnly` or `disableInternalLogger` keeps the console quiet. At this commit the startup banner (`extensions/index.ts:10`) and `store.pino` still print to stdout with either option. Another change decides whether the code or these sentences move, so this plan must not touch them:

- `apps/docs/content/configuration.mdx:336` and `:364`
- `apps/docs/content/faq.mdx:71-79`
- `apps/docs/content/features/transports.mdx:21` and `:23`
- `apps/docs/content/adapters/overview.mdx:133`
- `apps/docs/content/features/testing.mdx:10`
- `skills/logixlysia/SKILL.md:188` and `:492`

### Conventions

- Pages are MDX. Every unmarked ` ```ts ` block is compiled in CI against `packages/logixlysia/src` by `apps/docs/scripts/typecheck-snippets.ts`, and so are the ` ```ts ` blocks of `README.md` and `skills/logixlysia/SKILL.md`. Row 7 edits a comment inside such a block; keep it compiling. Do not add or remove `check=` markers.
- Docs prose in this repo is plain: short declarative sentences, no long dash as a connector.
- The reference logging library the maintainer compares against may be named only on the comparison page and the migration page. Do not name it anywhere you edit.
- `bun run format` reformats code inside MDX fences. Run it and commit what it changes in the files you touched; revert formatting changes it makes to files you did not touch.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` are a dependency's files, not rules of this repository. `turbo` may append a block to the root `AGENTS.md`; never commit that (`git checkout -- AGENTS.md`).

## Commands you will need

Run from the repository root unless a `cd` is shown.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build the package | `cd packages/logixlysia && bun run build` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0, `0 unexpected errors` |
| Everything CI runs locally | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `apps/docs/content/configuration.mdx` (line 311 only)
- `apps/docs/content/features/formatting.mdx` (lines 109 and 159-160 only)
- `apps/docs/content/introduction.mdx`
- `apps/docs/content/usage.mdx`
- `apps/docs/content/api-reference.mdx`
- `apps/docs/content/contributing.mdx`
- `packages/logixlysia/README.md` (lines 116-117 only)
- `SECURITY_MODEL.md`

**Out of scope** (do NOT touch, even though they look related):

- The console-silencing lines listed above.
- `README.md` at the root (a symbolic link; edit its target instead) and `skills/**`.
- Anything under `packages/logixlysia/src/`. This plan changes no behaviour and needs no changeset.
- The comparison page and the migration page, `apps/docs/components/**`, `plans/**`, `.github/**`.

## Git workflow

- Create the branch from `origin/main`: `git switch -c improve/p18b-246-docs-sentences-match-the-code origin/main`.
- Conventional Commits, one commit per logical unit, subject `type(scope): imperative summary`, lower-case after the colon, body in plain prose saying why. Example subject from this repo: `docs: list what autoRedact masks and map the PostHog drain to the Logs transport`.
- No attribution trailers of any kind: no `Co-Authored-By`, no `Signed-off-by`, no "Generated with" line. No mention of AI, agents, assistants, plans or plan numbers in any commit or file.
- If signing hangs or fails, commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request. The advisor does both.

## Steps

### Step 1: Confirm the rows

Install and build first (`bun install --frozen-lockfile`, then `cd packages/logixlysia && bun run build`). Open each file at the line in the table and confirm the text matches "The sentence today". Then run the two probes below from the repository root. They write only under `/tmp/logixlysia-246`.

Truncation (rows 1 and 2):

```bash
mkdir -p /tmp/logixlysia-246 && ln -sfn "$PWD/node_modules" /tmp/logixlysia-246/node_modules
cat > /tmp/logixlysia-246/long.ts <<EOF
import { Elysia } from 'elysia'
import logixlysia, { flushLogixlysia } from '$PWD/packages/logixlysia/src/index.ts'
import { createMemoryTransport } from '$PWD/packages/logixlysia/src/testing.ts'
const run = async (json: boolean) => {
  const file = \`/tmp/logixlysia-246/\${json ? 'json' : 'text'}.log\`
  await Bun.write(file, '')
  const memory = createMemoryTransport()
  const opts = { config: { logFilePath: file, transports: [memory], ...(json ? { consoleFormat: 'json' as const, fileFormat: 'json' as const } : {}) } }
  const app = new Elysia().use(logixlysia(opts)).get('/', ({ log }) => { log.info('M'.repeat(5000), { note: 'C'.repeat(5000) }); return 'x' })
  await app.handle(new Request('http://localhost/'))
  await flushLogixlysia(opts, { close: true })
  const line = (await Bun.file(file).text()).split('\n').find(l => l.includes('MMM')) ?? ''
  const count = (s: string, c: string) => s.split(c).length - 1
  console.error(\`\${json ? 'json' : 'text'} file: M \${count(line, 'M')} C \${count(line, 'C')}; transport: message \${memory.records[0]?.message.length}\`)
}
await run(false)
await run(true)
EOF
bun /tmp/logixlysia-246/long.ts 2>&1 >/tmp/logixlysia-246/stdout.txt
awk '{ m = gsub(/M/, "M"); c = gsub(/C/, "C"); if (m + c > 100) print "stdout line", NR, "M", m, "C", c }' /tmp/logixlysia-246/stdout.txt
```

**Verify** (output at `8d8c7fa`; a count can be one higher where the letter also appears in the line's own text, the thousands are what matter):

```
text file: M 2048 C 5000; transport: message 5000
json file: M 5001 C 5000; transport: message 5000
stdout line 1 M 2048 C 0
stdout line 2 M 0 C 2048
stdout line 4 M 5001 C 5000
```

Line 1 is the text message, line 2 its context tree row, line 4 the JSON console line.

`resolveOptions` (row 8):

```bash
cat > /tmp/logixlysia-246/throws.ts <<EOF
import { resolveOptions } from '$PWD/packages/logixlysia/src/index.ts'
const cases = {
  timestamp: { timestamp: 5 }, consoleFormat: { consoleFormat: 'xml' }, fileFormat: { fileFormat: 'xml' },
  transports: { transports: [{}] }, flushTimeoutMs: { flushTimeoutMs: -1 }, waitUntil: { waitUntil: 5 },
  enrichers: { enrichers: [5] }, requestId: { requestId: { generator: 5 } }, redactPatterns: { redactPatterns: ['x'] },
  autoRedact: { autoRedact: 'yes' }, useTransportsOnly: { useTransportsOnly: true }
}
for (const [name, config] of Object.entries(cases)) {
  try { resolveOptions({ config: config as never }); console.log(name, 'NO THROW') } catch { console.log(name, 'throws') }
}
EOF
bun /tmp/logixlysia-246/throws.ts
```

**Verify**: eleven lines, each ending in `throws`.

### Step 2: Edit

Apply every row of the table, in table order. For row 9, keep the tree inside its fence and align the `#` of each new line with the `#` of the lines around it.

**Verify**:

- `grep -rn "always get the whole string\|Piped stdout, files and transports" apps/docs/content` prints nothing
- `grep -c "error.at  src/routes/checkout.ts" apps/docs/content/features/formatting.mdx` prints `1`
- `grep -c "AI usage metrics" apps/docs/content/introduction.mdx` prints `0`
- `grep -c "age, or count" apps/docs/content/introduction.mdx packages/logixlysia/README.md` prints `0` for each file
- `grep -c "features/presets" apps/docs/content/introduction.mdx packages/logixlysia/README.md` prints `1` for each file
- `grep -c "pretty console + banner" apps/docs/content/usage.mdx` prints `0`
- `grep -c "waitUntil" apps/docs/content/api-reference.mdx` prints at least `1`
- `grep -cE "desertant.ts|enrichers.ts|http.ts|testing.ts" apps/docs/content/contributing.mdx` prints `4`
- `grep -c "U+2028" SECURITY_MODEL.md` prints `1`
- `git ls-files -s README.md` still starts with `120000`
- `cd apps/docs && bun run typecheck` exits 0 with `0 unexpected errors`

### Step 3: Commit

Run `bun run format`, then `bun run lint` (exit 0). Commit as three commits:

1. `docs: say where long log text is cut` (rows 1 and 2)
2. `docs: correct the landing lists, the dev preset and the resolveOptions errors` (rows 3 to 8)
3. `docs: list every entry file and the escaped invisible characters` (rows 9 and 10)

### Last step: full checks

**Verify**: `bun run check` exits 0. Run `git checkout -- AGENTS.md` if `turbo` touched it. `git status --short` is empty and `git diff --name-only origin/main...HEAD` lists only in-scope files.

## Test plan

- No new tests. The docs snippet checker compiles the edited `ts` block on `usage.mdx`. The two probes in Step 1 are the evidence for rows 1, 2 and 8; record their output in your report.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -rn "always get the whole string" apps/docs/content` prints nothing
- [ ] `grep -c "age, or count" apps/docs/content/introduction.mdx packages/logixlysia/README.md` prints `0` for each
- [ ] `grep -c "pretty console + banner" apps/docs/content/usage.mdx` prints `0`
- [ ] `grep -c "U+2028" SECURITY_MODEL.md` prints `1`
- [ ] `git diff origin/main...HEAD -- apps/docs/content/configuration.mdx | grep -c "^[-+][^-+]"` prints `2` (only line 311 changed in that file)
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files, nothing under `packages/logixlysia/src/`, `.changeset/` or `skills/`
- [ ] `bun run check` exits 0
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer line and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- A line in the table does not match the file (the docs have drifted).
- The truncation probe prints numbers other than the ones in Step 1, for example `text file: M 5000`. Report the output; do not edit rows 1 and 2.
- Any case in the `resolveOptions` probe prints `NO THROW`. Report which; drop that item from the row 8 sentence only after the reviewer agrees.
- An edit would need a change to one of the console-silencing lines listed as out of scope.
- `bun run typecheck` fails on a block you did not touch.

## Maintenance notes

- `configuration.mdx:311` and `formatting.mdx:109` say the same thing twice. If the 2048 cut changes (`sanitize.ts:48`), both change.
- The `resolveOptions` sentence lists every validator by hand. A new validator in `resolve-options.ts` needs a new word in it.
- The contributing tree lists entry files by hand. A new subpath in `package.json#exports` needs a line there.
