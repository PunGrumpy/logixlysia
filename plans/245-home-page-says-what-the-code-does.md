# Plan 245: The home page says what the code does

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8d8c7fa..HEAD -- apps/docs/components/home apps/docs/lib/version.ts apps/docs/pages/index.astro packages/logixlysia/src/extensions packages/logixlysia/src/logger/create-logger.ts packages/logixlysia/src/types/config.ts` If any of these files changed since this plan was written, compare the "Current state" excerpts against the live files before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `8d8c7fa`, 2026-12-10

## Why this matters

The home page is the first thing a new user reads, and it is the one part of the docs site that no check reads: the snippet checker compiles fenced `ts` blocks in `.mdx` pages, never `.astro` components. The page shows a filter config that is the wrong key with the wrong level names, so a reader who copies it gets a filter that does nothing and no error. It promises filters by HTTP method and status code, which do not exist, and a client IP on every line, which the default output never prints. Its FAQ calls the startup banner opt-in, though it is on by default. The animated terminal says it mirrors real output, but its timestamps, its error rows, its icon color and its two version numbers do not match what the plugin prints. After this plan every claim and every sample on the home page matches the code at the base commit, and the two version numbers in the terminal follow the repository instead of going stale.

## Current state

All paths are relative to the repository root. Line numbers are at commit `8d8c7fa`.

Files:

- `apps/docs/pages/index.astro`: the home page. It renders `Hero`, `Features`, `Adapters`, `Faq`, `Cta` and `Footer` from `apps/docs/components/home/`. Line 15-16: `const version = getLatestVersion()` from `../lib/version`, passed to `Hero` as a prop.
- `apps/docs/lib/version.ts`: the whole file is

  ```ts
  import { version } from '../../../packages/logixlysia/package.json'

  const repoUrl = 'https://github.com/PunGrumpy/logixlysia'

  export const getLatestVersion = (): string => version

  export const getReleaseUrl = (release: string): string =>
    `${repoUrl}/releases/tag/logixlysia%40${release}`
  ```

- `apps/docs/components/home/demo.astro`: the animated terminal in the hero (609 lines). Data in the frontmatter (lines 1-306), markup (308-394), client script (396-609).
- `apps/docs/components/home/features.astro`: five feature sections with demo tables (688 lines).
- `apps/docs/components/home/context-row.astro`: one row of the "Access log" table, including an IP cell.
- `apps/docs/components/home/faq.astro`: the home FAQ, a `faqs` array (lines 5-41).

### What the page says that the code contradicts

1. `features.astro:297-299`, the filter chip:

   ```astro
   <span class="..." data-filter-chip slot="chips">
     filter: &lbrace; level: ['warn', 'error'] &rbrace;
   </span>
   ```

   The option is `logFilter`, not `filter` (`packages/logixlysia/src/types/config.ts:415`, `logFilter?: LogFilter`), and its levels are `DEBUG`, `INFO`, `WARNING`, `ERROR`. Run at this commit: `resolveOptions({ config: { filter: { level: ['warn', 'error'] } } })` returns without error and filters nothing, and `resolveOptions({ config: { logFilter: { level: ['warn', 'error'] } } })` throws `logixlysia: invalid logFilter config — level must be an array of DEBUG, INFO, WARNING or ERROR, got ["warn","error"]`.

2. `features.astro:293-294`: "Filter by level, HTTP method, or status code. Health checks and favicons fade away — warnings and errors stay loud." and `faq.astro:17-18`: "Yes. Filter by log level, HTTP method, or status code so health checks and favicons stay out of your terminal while warnings and errors stay loud." `LogFilter` (`types/config.ts:69-100`) has only `level`, `include`, `exclude` (path globs) and `accessLine`. There is no method or status filter.

3. `features.astro:254-256`: "Method, path, status, duration, and client IP land on one readable line — captured automatically for every request, with no wrappers and no middleware chains." The table under it (`features.astro:260-279`, chip `.use(logixlysia())`) has an IP column fed by the `ip` field of each `contextRows` entry (lines 34, 47, 60, 73, 87) and `context-row.astro` (prop `ip`, rendered in its last `<td>`). The default line format is `'{now} {service}{icon} {method} {pathname} {status} {duration} {message}{speed}'` (`packages/logixlysia/src/logger/create-logger.ts:21-22`), with no `{ip}`, and `{ip}` prints nothing unless `ip: true` (`create-logger.ts:797`, `config?.ip === true && tokens.has('{ip}')`).

4. `faq.astro:12-13`: "No — the defaults are production-ready. Custom formats, filtering, file output, and the startup banner are all opt-in options on the same plugin." The banner is on by default: `packages/logixlysia/src/extensions/index.ts:10`, `const showStartupMessage = options.config?.showStartupMessage ?? true`, and line 24, `startupMessageFormat ?? 'banner'`.

5. `faq.astro:37-38`: "Pino under the hood, OpenTelemetry ready, and WebSocket aware. It runs anywhere Elysia runs, with Bun as the first-class runtime." The request lines are written by the plugin's own logger; Pino is the separate `store.pino` instance (`apps/docs/content/integrations/pino.mdx:6`: "The plugin's request lines are written by its own logger, not by Pino."). The package needs Bun or Node.js 22 or later (`packages/logixlysia/package.json:154-156`, `"engines": { "node": ">=22" }`; `apps/docs/content/faq.mdx:43`).

6. `features.astro:382-384`, the enrichers chip: `enrichers: [traceparentEnricher(), geoEnricher()]`, but the table under it (`enricherFields`, lines 220-226) shows `ua.browser` and `ua.device`, which only `userAgentEnricher()` adds (`packages/logixlysia/src/enrichers.ts:160-180`).

### The terminal demo against real output

`demo.astro:1-6` says:

```ts
// Mirrors logixlysia's real output: the `banner` startup box from
// extensions/banner.ts and the default log format from logger/create-logger.ts
// ({now} {service}{icon} {method} {pathname} {status} {duration} {message}{speed}),
// including chalk colors, method padding, duration rounding, and the ⚡ slow badge.
```

Real output, captured at this commit on a TTY with colors (the capture command is in Step 1), with ANSI codes removed:

```
┌─────────────────────────────┐
│                             │
│       Elysia v1.4.32        │
│                             │
│  🦊  http://localhost:3000  │
│       logixlysia v6.16.0    │
│                             │
└─────────────────────────────┘
12:58:54.104 [api-server]  🦊  GET     / 200 5ms 
12:58:54.144 [api-server]  🦊  POST    /auth/login 201 0.26ms 
12:58:54.151 [api-server]  🦊  GET     /favicon.ico 404 1ms NOT_FOUND
  └─ error.code  NOT_FOUND
12:58:54.778 [api-server]  🦊  GET     /reports/heavy 200 617ms 
12:58:55.985 [api-server]  🦊  GET     /export 200 1.2s  ⚡ slow
12:58:55.993 [api-server]  🦊  GET     /crash 500 4ms Route crashed
  └─ error.at  capture.ts:11:36
```

The ANSI colors in that capture: timestamp gray (90), `[api-server]` dim, the fox on a green background for INFO (42), yellow for WARNING (43), red for ERROR (41) (`create-logger.ts:266-280`, `getLevelIcon`); `GET` green bold, `POST` blue bold; path bright white; status green, yellow (404) or red (500); duration green under 500 ms, yellow under 1000 ms, red bold from 1000 ms (`create-logger.ts:222-245`); `⚡ slow` yellow; a tree key cyan and its value white (`create-logger.ts:509-510`).

Where `demo.astro` differs from it:

- Timestamps. `demo.astro:52-55`:

  ```ts
  const prefix = (time: string): TermPart => [
    c.muted,
    `2026-07-21 10:24:${time} [api-server] `
  ]
  ```

  and the client script's `timestamp()` at `demo.astro:536-540` builds `YYYY-MM-DD HH:MM:ss.SSS [api-server] `. On a TTY the plugin prints `HH:MM:ss.SSS` (`create-logger.ts:96`, `const TTY_TIMESTAMP_PATTERN = 'HH:MM:ss.SSS'`), with no date.
- Extra `error` rows. `demo.astro:106-114` adds `├─ error  NOT_FOUND` under the 404 line, and `demo.astro:172-180` and `:285-290` add `├─ error  Route crashed` under the crash line. The plugin leaves the `error` row out when the main line already ends with the same message (`create-logger.ts:631-634`, `if (safeMessage && safeMessage !== mainLineMessage)`), so real output has only `└─ error.code  NOT_FOUND` and `└─ error.at  <file>:<line>:<col>`. The tree keys use `c.mint`; real keys are cyan.
- The INFO fox background. `demo.astro:25`, `foxInfo: 'rounded-sm bg-[#a5d6ff]/15'`, is blue; real INFO is green.
- Version numbers, hard-coded. `demo.astro:35-44`:

  ```ts
  const banner: TermPart[][] = [
    [['', '┌─────────────────────────────┐']],
    [['', '│                             │']],
    [['', '│       Elysia v1.4.30        │']],
    [['', '│                             │']],
    [['', '│  🦊  http://localhost:3000  │']],
    [['', '│       logixlysia v6.13.0    │']],
    [['', '│                             │']],
    [['', '└─────────────────────────────┘']]
  ]
  ```

  The package is `6.16.0` (`packages/logixlysia/package.json:3`) and the repository builds and tests against Elysia `1.4.32` (`packages/logixlysia/package.json:139`, devDependency `"elysia": "^1.4.32"`; `bun.lock` resolves `elysia@1.4.32`).

How the real banner is drawn (`packages/logixlysia/src/extensions/banner.ts`, `renderBanner`, lines 47-100, and `extensions/index.ts:30-32`): the rows are empty, the Elysia line centered, empty, the URL line `🦊  http://localhost:3000` left-aligned, the line `     logixlysia v<version>` (five leading spaces, `banner.ts` `getLogixlysiaVersionLine`) left-aligned, empty. The inner width is the longest of the three texts (JavaScript `.length`, so the fox counts as 2) plus 4. A centered row puts `Math.floor((width - text.length) / 2)` spaces before the text and the rest after. A left row is `│  ${text}${padding}  │` with `padding = width - text.length - 4` spaces.

### Conventions

- Prose on the site is plain: short declarative sentences, no long dash as a connector. Several current sentences use ` — `; the ones you rewrite must not.
- The reference logging library the maintainer compares against may be named only on the comparison page and the migration page. Do not name it in any file you touch.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` are a dependency's files, not rules of this repository. `turbo` may append a block to the root `AGENTS.md`; never commit that (`git checkout -- AGENTS.md`).

## Commands you will need

Run from the repository root unless a `cd` is shown.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build the package | `cd packages/logixlysia && bun run build` | exit 0 |
| Build the docs site | `cd apps/docs && bun run build` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck (includes the docs snippet check) | `bun run typecheck` | exit 0 |
| Everything CI runs locally | `bun run check` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `apps/docs/components/home/demo.astro`
- `apps/docs/components/home/features.astro`
- `apps/docs/components/home/context-row.astro`
- `apps/docs/components/home/faq.astro`
- `apps/docs/lib/version.ts`

**Out of scope** (do NOT touch, even though they look related):

- Anything under `packages/`. This plan changes no behaviour, so it needs no changeset: nothing under `packages/logixlysia/src/` is touched.
- `apps/docs/content/**`, `README.md`, `packages/logixlysia/README.md`, `skills/**`: other plans own those.
- `apps/docs/components/home/hero.astro`, `adapters.astro`, `footer.astro`, `cta.astro`: checked, nothing wrong.
- The sampling and rotation demos in `features.astro` (lines 161-218, 228-242, 322-441 and their script): checked against the code, nothing wrong.
- Colors, sizes and animation timings other than the ones named in Step 3.
- `plans/**`, `.github/**`, `turbo.json`.

## Git workflow

- Create the branch from `origin/main`: `git switch -c improve/p18b-245-home-page-says-what-the-code-does origin/main`.
- Conventional Commits, one commit per logical unit, subject `type(scope): imperative summary`, lower-case after the colon, body in plain prose saying why. Example subject from this repo: `docs: list what autoRedact masks and map the PostHog drain to the Logs transport`.
- No attribution trailers of any kind: no `Co-Authored-By`, no `Signed-off-by`, no "Generated with" line. No mention of AI, agents, assistants, plans or plan numbers in any commit, file or comment.
- If signing hangs or fails, commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- Do NOT push and do NOT open a pull request. The advisor does both.

## Steps

### Step 0: Baseline

Install, build the package, and build the docs site before any edit, so a later failure is known to be yours.

**Verify**: `bun install --frozen-lockfile` exit 0; `cd packages/logixlysia && bun run build` exit 0; `cd apps/docs && bun run build` exit 0. If the docs build fails here, STOP (see STOP conditions).

### Step 1: Capture the real terminal output

Write a capture script outside the repository, link it to the repository's `node_modules`, and run it on a pseudo-terminal so the plugin prints its TTY format with colors. Replace `<repo>` with the absolute path of your worktree.

```bash
mkdir -p /tmp/logixlysia-demo
ln -sfn <repo>/node_modules /tmp/logixlysia-demo/node_modules
cat > /tmp/logixlysia-demo/capture.ts <<'EOF'
import { Elysia } from 'elysia'
import logixlysia from '<repo>/packages/logixlysia/src/index.ts'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const app = new Elysia()
  .use(logixlysia({ config: { service: 'api-server' } }))
  .get('/', () => 'ok')
  .post('/auth/login', ({ set }) => { set.status = 201; return 'ok' })
  .get('/reports/heavy', async () => { await sleep(613); return 'ok' })
  .get('/export', async () => { await sleep(1200); return 'ok' })
  .get('/crash', () => { throw new Error('Route crashed') })
  .listen(3000)

const base = 'http://localhost:3000'
await sleep(100)
await fetch(`${base}/`)
await fetch(`${base}/auth/login`, { method: 'POST' })
await fetch(`${base}/favicon.ico`)
await fetch(`${base}/reports/heavy`)
await fetch(`${base}/export`)
await fetch(`${base}/crash`)
await sleep(100)
app.stop()
process.exit(0)
EOF
```

Edit the two `<repo>` placeholders inside the file too. Then run it under `script` (Linux form shown; on macOS use `script -q /tmp/logixlysia-demo/tty.txt env -u NO_COLOR -u CI bun /tmp/logixlysia-demo/capture.ts`):

```bash
TERM=xterm-256color script -q -c "env -u NO_COLOR -u CI bun /tmp/logixlysia-demo/capture.ts" /tmp/logixlysia-demo/tty.txt
sed 's/\x1b\[[0-9;]*m//g' /tmp/logixlysia-demo/tty.txt
cat -v /tmp/logixlysia-demo/tty.txt | grep -c '\^\[\[42m'
```

**Verify**: the `sed` output has the same shape as the capture in "Current state": the 8-line box with `Elysia v1.4.32` and `logixlysia v6.16.0`, then six request lines that start with `HH:MM:ss.SSS [api-server]`, one `└─ error.code  NOT_FOUND` row after the 404 line, one `└─ error.at  capture.ts:<line>:<col>` row after the 500 line, and no `├─ error` row. Timestamps and durations differ from run to run; that is expected. The `grep -c` prints 4 or more (green fox backgrounds, so colors were on). If port 3000 is busy, change both `3000`s in the script and run again. Keep `tty.txt`: Step 3 uses it as the reference.

### Step 2: Read the Elysia version from the repository

In `apps/docs/lib/version.ts`, import `devDependencies` next to `version` from the same `package.json`, and export a `getElysiaVersion` that returns the devDependency range without its operator:

```ts
import {
  devDependencies,
  version
} from '../../../packages/logixlysia/package.json'

const RANGE_OPERATOR = /^\D+/u

// The Elysia release the package is built and tested against here; dependency
// bumps move it, so the home page terminal never shows a stale number.
export const getElysiaVersion = (): string =>
  devDependencies.elysia.replace(RANGE_OPERATOR, '')
```

Keep `getLatestVersion` and `getReleaseUrl` as they are.

Why this number: the plugin's real banner prints the Elysia version installed next to it. The docs app does not depend on Elysia, so the closest fact the repository holds is the devDependency of `packages/logixlysia`, `^1.4.32`, which `bun.lock` resolves to exactly `1.4.32`. Dependabot raises it, so the home page follows without an edit.

**Verify**: `cd apps/docs && bun -e "import { getElysiaVersion, getLatestVersion } from './lib/version.ts'; console.log(getElysiaVersion(), getLatestVersion())"` prints `1.4.32 6.16.0`.

### Step 3: Rebuild the terminal demo from the capture

All edits in `apps/docs/components/home/demo.astro`.

1. Versions. Import `getElysiaVersion` and `getLatestVersion` from `'../../lib/version'`. Replace the literal `banner` array (lines 35-44) with rows built from the two versions, the same way `renderBanner` draws them:

   ```ts
   const BANNER_URL_LINE = '🦊  http://localhost:3000'

   const bannerRows = (): string[] => {
     const versionLine = `Elysia v${getElysiaVersion()}`
     const logixlysiaLine = `     logixlysia v${getLatestVersion()}`
     const width =
       Math.max(
         versionLine.length,
         BANNER_URL_LINE.length,
         logixlysiaLine.length
       ) + 4
     const empty = `│${' '.repeat(width)}│`
     const before = Math.floor((width - versionLine.length) / 2)
     const after = width - versionLine.length - before
     const left = (text: string) =>
       `│  ${text}${' '.repeat(Math.max(0, width - text.length - 4))}  │`
     return [
       `┌${'─'.repeat(width)}┐`,
       empty,
       `│${' '.repeat(before)}${versionLine}${' '.repeat(after)}│`,
       empty,
       left(BANNER_URL_LINE),
       left(logixlysiaLine),
       empty,
       `└${'─'.repeat(width)}┘`
     ]
   }

   const banner: TermPart[][] = bannerRows().map(text => [['', text]])
   ```

   `bannerLines` (lines 46-50) stays as it is.
2. Timestamps. Change `prefix` (lines 52-55) so the text is `` `10:24:${time} [api-server] ` ``: the date part goes. In the client script, change `timestamp()` (lines 537-540) to return `` `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)} [api-server] ` ``.
3. Error rows. Delete the `├─ error  NOT_FOUND` line object (lines 106-114). Delete the `├─ error  Route crashed` line object (lines 172-180). In `interactiveRoutes`, delete the `├─ error  Route crashed` row of the `crash` route (lines 285-290). The remaining tree rows (`└─ error.code  NOT_FOUND`, `└─ error.at  src/index.ts:12:11`) keep their `└─ ` prefix.
4. Colors. Add `cyan: 'text-[#a5f3fc]'` to the `c` object (keep its keys in alphabetical order) and use `c.cyan` instead of `c.mint` for the two tree keys `error.code` and `error.at` (in `termLines` and in the `crash` route). Change `foxInfo` to `'rounded-sm bg-[#99ffe4]/20'` so the INFO fox sits on green like the real one.
5. Keep the illustrative values: the six routes, their durations (`3ms`, `38ms`, `1ms`, `613ms`, `1.2s`, `2ms`), the `NOT_FOUND` and `Route crashed` messages and the `src/index.ts:12:11` location stay. Only the shape and colors change.

Compare the result with `/tmp/logixlysia-demo/tty.txt` line by line: same rows in the same order, same spacing between parts, same tree prefixes.

**Verify**:

- `grep -c "2026-07-21" apps/docs/components/home/demo.astro` prints `0`
- `grep -cE "v1\.4\.30|v6\.13\.0|Elysia v1|logixlysia v6" apps/docs/components/home/demo.astro` prints `0`
- `grep -c "'error'\]" apps/docs/components/home/demo.astro` prints `0`
- `grep -c "getElysiaVersion" apps/docs/components/home/demo.astro` prints `2` (import and call)

### Step 4: Fix the feature sections

All edits in `apps/docs/components/home/features.astro` and `context-row.astro`.

1. Access log (lines 254-256). Replace the paragraph with: `Method, path, status and duration land on one readable line for every request, with no wrappers and no middleware chains.`
2. Remove the IP column. Delete the `ip: '...'` line from each of the five `contextRows` entries (lines 34, 47, 60, 73, 87). Delete the `<th ...>IP</th>` header (line 271) and give the `Duration` header (line 270) the last-column class instead: `<th scope="col" class:list={[th, 'pr-0']}>Duration</th>`. Change the table's `aria-label` (line 261) to `Example access log: five requests, each with its time, method, path, status and duration`. In `context-row.astro`, remove `ip: string` from `Props`, remove `ip` from the destructuring, and delete the last `<td>` that renders `{ip}`.
3. Filtering (lines 293-294). Replace the paragraph with: `Filter by level or by path. Health checks and favicons fade away, and warnings and errors stay loud.`
4. Filter chip (line 298). Replace the text with `logFilter: &lbrace; level: ['WARNING', 'ERROR'] &rbrace;`. The rows already match it: with only `WARNING` and `ERROR`, the 404 (`WARNING`) and the 500 (`ERROR`) stay and the three 2xx lines (`INFO`) go.
5. Enrichers chip (line 383). Replace the text with `enrichers: [traceparentEnricher(), geoEnricher(), userAgentEnricher()]`.

**Verify**:

- `grep -cE "filter: &lbrace;|'warn'|HTTP method|client IP|ip: '" apps/docs/components/home/features.astro` prints `0`
- `grep -c "ip" apps/docs/components/home/context-row.astro` prints `0`
- `bun -e "import { resolveOptions } from './packages/logixlysia/src/index.ts'; resolveOptions({ config: { logFilter: { level: ['WARNING', 'ERROR'] } } }); console.log('accepted')"` prints `accepted`

### Step 5: Fix the FAQ

In `apps/docs/components/home/faq.astro`, replace three `answer` strings:

- Lines 12-13 ("Does it need configuration?"): `No. .use(logixlysia()) works with the defaults. Custom formats, filtering, file output and adapters are options on the same plugin, and the startup banner stays on until you set showStartupMessage: false.`
- Lines 17-18 ("Can I filter logs?"): `Yes. Filter by log level, or by path with include and exclude globs, so health checks and favicons stay out of your terminal while warnings and errors stay loud.`
- Lines 37-38 ("Does it fit my stack?"): `It is OpenTelemetry ready and WebSocket aware, and store.pino gives you a Pino instance for your own logs. It runs on Bun and on Node.js 22 or later.`

**Verify**: `grep -cE "opt-in|HTTP method|under the hood|anywhere Elysia runs" apps/docs/components/home/faq.astro` prints `0`.

### Step 6: Build, check and commit

Run `bun run format`, then:

**Verify**:

- `cd apps/docs && bun run build` exits 0
- `grep -rl "Elysia v1.4.32" apps/docs/dist --include=*.html | head -1` prints a path, and `grep -rl "logixlysia v6.16.0" apps/docs/dist --include=*.html | head -1` prints a path (the versions reach the built page)
- `grep -rlE "v1\.4\.30|v6\.13\.0|2026-07-21 10:24" apps/docs/dist --include=*.html | head -1` prints nothing
- `bun run check` exits 0
- `git checkout -- AGENTS.md` if `turbo` touched it; `git status --short` lists only in-scope files

Commit as three commits:

1. `docs(home): draw the terminal demo from real output` (`demo.astro`, `lib/version.ts`)
2. `docs(home): show the filter and enricher options as the code takes them` (`features.astro`, `context-row.astro`)
3. `docs(home): correct the banner, filter and runtime answers in the FAQ` (`faq.astro`)

## Test plan

- No unit tests: `.astro` components are not compiled by the snippet checker. The proof is the capture in Step 1, the grep checks in Steps 3-5, and the built HTML in Step 6.
- Open `apps/docs/dist/index.html` in a text editor and read the terminal block once: banner box with today's versions, six request lines with `HH:MM:ss.SSS` timestamps, one tree row under the 404 and one under the 500.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -c "2026-07-21" apps/docs/components/home/demo.astro` prints `0`
- [ ] `grep -cE "v1\.4\.30|v6\.13\.0" apps/docs/components/home/demo.astro` prints `0`
- [ ] `grep -c "'error'\]" apps/docs/components/home/demo.astro` prints `0`
- [ ] `grep -cE "filter: &lbrace;|'warn'|HTTP method|client IP" apps/docs/components/home/features.astro` prints `0`
- [ ] `grep -cE "opt-in|HTTP method|under the hood|anywhere Elysia runs" apps/docs/components/home/faq.astro` prints `0`
- [ ] `grep -rl "Elysia v1.4.32" apps/docs/dist --include=*.html` prints at least one path after `cd apps/docs && bun run build`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only the five in-scope files; nothing under `packages/` or `.changeset/`
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer line and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- An excerpt in "Current state" does not match the file at that line.
- The docs site build fails in Step 0, before any edit. Report the last 20 lines of its output.
- The capture in Step 1 shows a `├─ error` row under the 404 or the 500 line, a timestamp with a date, or a fox on a blue background for the 200 lines. The code has changed and the demo spec in Step 3 is wrong.
- The capture shows different version numbers from `getElysiaVersion()` and `getLatestVersion()` in Step 2 (for example after a dependency bump). Report both pairs.
- `resolveOptions` rejects `logFilter: { level: ['WARNING', 'ERROR'] }` in Step 4.
- Removing the IP column breaks another component that imports `context-row.astro` (only `features.astro:3` does at this commit).
- `bun run check` fails on a file you did not touch.

## Maintenance notes

- `demo.astro` now draws the banner box itself, copying the layout of `packages/logixlysia/src/extensions/banner.ts` (`renderBanner`). If that layout changes, change `bannerRows` with it. A reviewer should diff the two by eye.
- The demo shows the Elysia version from the package's devDependency range. If the repository ever tests against a different Elysia than it pins there, that number and the user's banner can differ.
- No check reads `.astro` copy. A later plan adds a link check that covers these components; sentences and samples still need a human read.
