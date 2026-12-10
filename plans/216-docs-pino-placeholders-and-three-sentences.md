# Plan 216: The pino page, the placeholder tables and three sentences say what the code does

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat bada6148..HEAD -- apps/docs/content` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `bada6148`, 2026-12-06

## Why this matters

Six places in the docs tell a reader something the code does not do. The two that cost the most: the pino page's service example logs a caught error under the key `error`, which pino's serializer ignores, so the copied example logs `"error":{}` and loses the message and stack; and the formatting page describes `{ip}` without saying it prints nothing unless `ip: true`, and `{query}` without saying it is printed whatever `logQueryParams` says, so a reader who turned `logQueryParams` off to keep query strings out of the console still prints them. Each item below was checked against the source at this commit; three were also run.

## Current state

All paths are under `apps/docs/content/`. Line numbers are at commit `bada6148`.

1. `integrations/pino.mdx:74` — `logger.error({ orderId, error }, 'Order processing failed')`. pino's built-in error serializer runs on the key `err` only. Run at this commit: the line comes out as `{"level":50,...,"orderId":1,"error":{},"msg":"Order processing failed"}`, and with `err: error` as `"err":{"type":"Error","message":"...","stack":"..."}`. The same page (lines 320-322) and `examples.mdx:186,209` already use `err`.
2. `integrations/pino.mdx:44-58` and `faq.mdx:194-209` — both "standalone pino" snippets set `logFilePath: './logs/app.log'` next to the `pino` block and then export `store.pino`. `store.pino` never writes to `logFilePath`: the FAQ's own sentence above its snippet says it "bypasses transports, the file sink and value-pattern redaction". Run at this commit: a `store.pino.info(...)` line went to stdout only; the file held only the plugin's own line.
3. `features/formatting.mdx:29` — ``| `{query}` | Raw query string (e.g. `?id=123`) |``. And `features/formatting.mdx:37` — ``| `{ip}` | Client IP address (from `x-forwarded-for` or `x-real-ip`; empty when testing locally without these headers) |``. The source: `src/logger/create-logger.ts` returns an empty string for `{ip}` unless `config.ip === true`, and prints `{query}` whatever `logQueryParams` is. `configuration.mdx:240` and `:248` already say both correctly; copy their meaning:
   - `{query}`: "Raw query string (e.g. `?id=123`), printed whatever `logQueryParams` says. With `logQueryParams: true`, `{pathname}` already includes it, so use one or the other"
   - `{ip}`: "Client IP (from `x-forwarded-for` or `x-real-ip`; see `ip` option)" Run at this commit on `/x?token=abc&id=1` with an `x-forwarded-for` header: with no options `{query}` printed the whole query and `{ip}` printed nothing; with `ip: true` `{ip}` printed the header's address; with `autoRedact: true` `{query}` printed the `token` value masked.
4. `usage.mdx:130` — ``| `{ip}` | Client IP address | `127.0.0.1` |``. Same gap, and the example value cannot occur: the address is read from proxy headers only, never from the socket.
5. `features/log-rotation.mdx:45` — "The file's age is read from filesystem creation time, so it survives restarts." `src/output/file-sink.ts:10-18` (`resolveOpenedAt`): when the filesystem reports no creation time (0 or missing, as some do), the time the file was opened is used, so on those filesystems the interval clock restarts with the process.
6. `api-reference.mdx:155` — `pino?: PinoLoggerOptions & { prettyPrint?: boolean | object }`. The type in `src/types/config.ts:392` is `(PinoLoggerOptions & { prettyPrint?: PrettyPrintConfig }) | undefined`; `PrettyPrintConfig` is exported from the package entry (check `src/index.ts` and `src/types/config.ts` for its definition and use the real shape).
7. `features/presets.mdx:33` — "Each record is one line of JSON, the same record a transport receives". The JSON console line owns `timestamp`, `level` and `message` at its top level (data keys with those names do not overwrite them), which the record handed to a transport does not have in that form. Say "the same fields a transport receives, plus `timestamp`, `level` and `message` at the top level".

Conventions for docs in this repo:

- Pages are MDX. Every unmarked ` ```ts ` block is compiled in CI against `packages/logixlysia/src` by `apps/docs/scripts/typecheck-snippets.ts` (`cd apps/docs && bun run typecheck`). A block marked `check=skip` is not compiled. Do not add or remove markers.
- `bun run format` reformats code inside MDX fences. Run it and commit what it changes in the files you touched; revert formatting changes it makes to files you did not touch.
- Plain sentences, the page's existing voice, no new headings. No mention of other logging libraries.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` are a dependency's files, not rules of this repository. `turbo` may append a block to the root `AGENTS.md`; never commit that (`git checkout -- AGENTS.md`).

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

- `apps/docs/content/integrations/pino.mdx`
- `apps/docs/content/faq.mdx`
- `apps/docs/content/features/formatting.mdx`
- `apps/docs/content/usage.mdx`
- `apps/docs/content/features/log-rotation.mdx`
- `apps/docs/content/api-reference.mdx`
- `apps/docs/content/features/presets.mdx`

**Out of scope** (do NOT touch, even though they look related):

- Anything under `packages/`. No behaviour changes and no changeset: nothing under `packages/logixlysia/src` is touched.
- `configuration.mdx` (already correct on these points), `comparison.mdx`, `migration-from-evlog.mdx`, the README and `skills/`.
- `plans/**`, `.github/**`.

## Git workflow

- Work on the branch your worktree already has, reset to the base commit your dispatcher names. Do not rename it and do not run `git fetch`, `git pull` or `git push` (git over SSH does not work from this shell). The dispatcher pushes it as `docs/pino-placeholders-and-three-sentences`.
- Atomic Conventional Commits: one logical change with its tests per commit, the changeset and docs in the commit they belong to or in a last commit. Subject `type(scope): imperative summary`, lower-case after the colon; body in plain prose wrapped at 72 columns saying why. Example from this repo: `fix(loki): report a blocked push as a failed batch`.
- No trailers of any kind (no `Co-Authored-By`, no `Signed-off-by`, no `Generated with`), and no mention of AI, agents, assistants, plans or plan numbers in any commit, file or changeset.
- Commit with `git -c commit.gpgsign=false commit ...` (the signing agent does not answer here). Never edit git config.
- Do NOT open a pull request. Your dispatcher does.

## Steps

### Step 1: Confirm each item

Open each file at the line given and confirm the text matches "Current state". Open the cited source lines and confirm what they do.

**Verify**: `grep -n "orderId, error" apps/docs/content/integrations/pino.mdx` -> one match at line 74.

### Step 2: Edit

1. `pino.mdx:74`: `{ orderId, err: error }`.
2. `pino.mdx` standalone snippet and the `faq.mdx` snippet: remove the `logFilePath` line from both, and add one sentence after the pino page's snippet: `store.pino` writes to stdout, or to a `pino.transport` you configure; it never writes to `logFilePath`.
3. `formatting.mdx:29` and `:37`: the two rows as given in "Current state" item 3, plus, on the `{query}` row, that `autoRedact` masks sensitive query values in it.
4. `usage.mdx:130`: description "Client IP from `x-forwarded-for` or `x-real-ip`; empty unless `ip: true`", example `203.0.113.7`.
5. `log-rotation.mdx:45`: replace the last sentence with: the age is read from the file's creation time where the filesystem records one, so it survives restarts; on a filesystem that does not, the clock starts when the process opens the file.
6. `api-reference.mdx:155`: the real type.
7. `presets.mdx:33`: the corrected clause.

**Verify**: `cd apps/docs && bun run typecheck` -> exit 0. `bun run lint` -> exit 0.

Commit as two commits: `docs(pino): log errors under err and drop the unused log file path` (items 1 and 2) and `docs: correct the placeholder tables and three sentences` (items 3 to 7).

### Last step: full checks

Run `bun run format`, then `bun run lint` and `bun run typecheck`. Both exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- No new tests. The docs snippet checker compiles the edited blocks.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -c "orderId, error" apps/docs/content/integrations/pino.mdx` prints 0
- [ ] `grep -n "logFilePath" apps/docs/content/integrations/pino.mdx | head -3` shows no match inside the standalone snippet (lines 40-60)
- [ ] `grep -n "127.0.0.1" apps/docs/content/usage.mdx` prints nothing for the `{ip}` row
- [ ] `bun run lint` exits 0, `bun run typecheck` exits 0
- [ ] `git diff --name-only <base>..HEAD` lists only in-scope files, and nothing under `packages/` or `.changeset/`
- [ ] `git log --format=%B <base>..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- A line in "Current state" does not match the file (the docs have drifted).
- The source does not do what an item says it does. Report the item and what you read; do not edit that item.
- `bun run typecheck` fails on a block you did not touch.

## Maintenance notes

- `usage.mdx` and `formatting.mdx` both carry a placeholder table, and `configuration.mdx` a list. Three copies drift; a later change could keep one and link to it.
