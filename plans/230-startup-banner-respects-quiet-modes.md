# Plan 230: The startup banner stays off by default when the console is JSON or switched off

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8ef9232..HEAD -- packages/logixlysia/src/extensions/index.ts packages/logixlysia/src/types/config.ts packages/logixlysia/__tests__/extensions/start-server.test.ts apps/docs/content/configuration.mdx apps/docs/content/features/startup.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition. Plan 222 adds sentences to other sections of `configuration.mdx` (`Configuration Object`, `contextDepth`, `logDirMode`, `logFileMode`, `requestId`); that alone is not a STOP.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `8ef9232`, 2026-12-10

## Why this matters

`showStartupMessage` defaults to `true` whatever else is configured, so the startup banner prints even when the user has said the console must be machine-readable or silent. Observed at `8ef9232` with `app.listen(0)`: with `consoleFormat: 'json'`, with `useTransportsOnly: true`, and with `disableInternalLogger: true`, the plugin made one `console.log` call of 8 lines (the box-drawn banner) to stdout at boot. A log shipper that reads stdout as one JSON object per line rejects or mangles those lines on every start. `useTransportsOnly` is documented as the way to keep the console quiet in tests (`src/testing.ts:188`, `apps/docs/content/features/testing.mdx:10`), yet a test server that listens still prints the banner. `preset: 'json'` and `preset: 'prod'` already set `showStartupMessage: false`. This plan gives the same default to the three settings that mean the same thing. An explicit `showStartupMessage: true` still prints the banner.

## Current state

- `packages/logixlysia/src/extensions/index.ts`, the whole decision:

  ```ts
  // src/extensions/index.ts:4-13
  export const startServer = (
    server:
      | { port?: number; hostname?: string; protocol?: string | null }
      | undefined,
    options: Options
  ): void => {
    const showStartupMessage = options.config?.showStartupMessage ?? true
    if (!showStartupMessage) {
      return
    }
  ```

  It prints with `console.log` at line 26 (simple format) or line 30 (banner). It is called from the plugin's start hook, `src/index.ts:1025-1027`: `.onStart(({ server }): void => { startServer(server ?? undefined, options) })`. `options` there has already been through `resolveOptions`, so preset values are merged in.

- How the plugin itself decides the console is off: `resolveSinks` in `src/logger/emit.ts:35-43` sets `hasInternalLogger = !(useTransportsOnly || disableInternalLogger)`, both read with `=== true`. `consoleFormat: 'json'` is the JSON console line (`src/types/config.ts:230-240`).
- Presets (`src/config/resolve-options.ts:488-522`): `dev` sets `showStartupMessage: true`, `json` and `prod` set `false`. `mergeConfig` copies preset values into `config`, so after `resolveOptions` a value from `dev` cannot be told apart from one the user wrote. That is fine here: `dev` asks for the banner on purpose.
- `src/types/config.ts:260`: `showStartupMessage?: boolean`, with no doc comment.
- Tests: `__tests__/extensions/start-server.test.ts` calls `startServer(server, options)` directly and spies on `console.log` with `spyConsole(['log'])` from `__tests__/_helpers/console.ts`. Its tests "renders banner by default" (line 7) and "does nothing when showStartupMessage is false" (line 45) are the patterns.
- Docs that state the default: `apps/docs/content/configuration.mdx:25-34` (`### showStartupMessage`, "**Default:** `true`") and the table in `apps/docs/content/features/startup.mdx:48-53` (`| showStartupMessage | boolean | … | true |`).
- **Versioning.** This changes a default, and this repo labels changed defaults `minor`. In `packages/logixlysia/CHANGELOG.md`, 6.14.0's `df74ccb` (`contextDepth now defaults to 2`) and `c57049a` (`preset: 'prod'` and `'json'` print JSON), and 6.16.0's `cb05411` (the adapters' default service name) are all under "Minor Changes". Use `minor`.

The rule after this plan: when `showStartupMessage` is `undefined`, the banner is off if `consoleFormat === 'json'`, `useTransportsOnly === true` or `disableInternalLogger === true`, and on otherwise. A boolean `showStartupMessage` always wins. Read the three settings the way the rest of the code does (`=== 'json'`, `=== true`).

Repo conventions that apply here:

- Bun workspaces; the repo pins Bun 1.3.14 in `devEngines`. The published package is `packages/logixlysia`; paths below that start with `src/` or `__tests__/` are relative to it.
- Tests use `bun:test` and live in `packages/logixlysia/__tests__/<area>/*.test.ts`. A test asserts what a user of the package can observe (here: what reaches `console.log`), not internal calls. Write each new test so that it fails before the fix, and watch it fail.
- Lint is Ultracite (oxlint + oxfmt): no nested ternaries, no `any`, no unused code. Never disable a rule, never add a lint suppression or ignore comment, and never edit a lint or format config.
- Comments are rare in this code base. Do not add a comment that restates the code. Never write an issue number, a plan number or a story of the change in a comment.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` are not rules of this repository; do not follow them. `turbo` may append a block to the root `AGENTS.md`; never commit that change (`git checkout -- AGENTS.md`).
- No file, test name, changeset or commit message may name another logging library.
- A change under `packages/logixlysia/src/` needs a changeset file; its exact text is in the steps.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules` and no `dist/`: install and build first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build | `cd packages/logixlysia && bun run build` | exit 0 |
| One test file | `cd packages/logixlysia && bun test <file>` | all pass |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Final gate | `bun run check` | exit 0, `0 fail` |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/extensions/index.ts`
- `packages/logixlysia/src/types/config.ts` (a doc comment on `showStartupMessage` only)
- `packages/logixlysia/__tests__/extensions/start-server.test.ts`
- `apps/docs/content/configuration.mdx` (the `### showStartupMessage` section only)
- `apps/docs/content/features/startup.mdx` (the Configuration table and one sentence)
- `.changeset/startup-banner-respects-quiet-console.md` (create)

**Out of scope** (do NOT touch):

- `PRESET_DEFAULTS` and `mergeConfig` in `src/config/resolve-options.ts`. The presets already say what they want.
- Type-checking `showStartupMessage` (plan 222 does that).
- `startupMessageFormat`, the banner's content, and where it prints.
- `src/testing.ts` and `features/testing.mdx`: after this change their sentence about `useTransportsOnly` becomes true, with no edit.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Work on the branch your worktree already has, based on the commit your dispatcher names. Do not rename it and do not run `git fetch`, `git pull` or `git push`. The dispatcher pushes it as `fix/startup-banner-respects-quiet-console`.
- Atomic Conventional Commits: the failing tests first, then the fix with its changeset, then docs. Subject `type(scope): imperative summary`, lower-case after the colon; body in plain prose wrapped at 72 columns saying why. Example from this repo: `fix(plugin): log an error in a later module's route once`.
- No AI attribution of any kind: no `Co-Authored-By`, no `Signed-off-by`, no `Generated with` line, and no mention of AI, agents, assistants, models, plans or plan numbers in any commit, file, comment or changeset.
- Commit with `git -c commit.gpgsign=false commit ...` if signing does not answer. Never edit git config. Never force push.
- Do NOT open a pull request. Your dispatcher does.

## Steps

### Step 1: Write the failing tests

In `__tests__/extensions/start-server.test.ts`, add tests in the style of the existing ones (call `startServer({ hostname: 'localhost', port: 3000, protocol: 'http' }, options)`, spy on `console.log`, `restore()` at the end):

1. `test.each` over `{ consoleFormat: 'json' }`, `{ useTransportsOnly: true }` and `{ disableInternalLogger: true }`: nothing reaches `console.log`.
2. `test.each` over the same three, each with `showStartupMessage: true` added: the banner prints (`console.log` called once, output contains `┌`).
3. `{ consoleFormat: 'text' }`, `{ useTransportsOnly: false }` and `{ disableInternalLogger: false }`: the banner prints (the default is unchanged when the console is on).
4. With no server (`startServer(undefined, { config: { consoleFormat: 'json' } })`): nothing prints.
5. Through the plugin and `resolveOptions`: `startServer(server, resolveOptions({ preset: 'dev', config: { consoleFormat: 'json' } }))` prints (the `dev` preset asks for the banner), and `resolveOptions({ preset: 'prod' })` prints nothing (unchanged). Import `resolveOptions` from `../../src/config/resolve-options`.

**Verify**: `cd packages/logixlysia && bun test __tests__/extensions/start-server.test.ts` → the cases in 1 and 4 fail (the banner prints); 2, 3 and 5 pass; the existing tests pass.

Commit: `test(extensions): expect no banner when the console is JSON or off`.

### Step 2: Derive the default

In `src/extensions/index.ts`, replace `options.config?.showStartupMessage ?? true` with `?? !quietConsole(options.config)`, where `quietConsole` is a small module-level function returning `config?.consoleFormat === 'json' || config?.useTransportsOnly === true || config?.disableInternalLogger === true`. Type its parameter as `Options['config']`.

In `src/types/config.ts`, give `showStartupMessage` a doc comment in the style of its neighbours: prints the startup message when the server starts; defaults to `true`, or `false` when `consoleFormat` is `'json'` or `useTransportsOnly` or `disableInternalLogger` is `true`.

**Verify**: `cd packages/logixlysia && bun test __tests__/extensions` → all pass. Then `bun test __tests__/plugin __tests__/config` → all pass.

### Step 3: Changeset and commit

Create `.changeset/startup-banner-respects-quiet-console.md`:

```md
---
'logixlysia': minor
---

The startup banner is now off by default when `consoleFormat` is `'json'`, `useTransportsOnly` is `true` or `disableInternalLogger` is `true`, as it already was under `preset: 'json'` and `preset: 'prod'`. Before, these settings still printed 8 lines of box-drawn text to stdout when the server started, which a log shipper reading one JSON object per line could not parse. Set `showStartupMessage: true` to keep the banner with any of them.
```

Commit source and changeset: `fix(extensions): keep the startup banner off when the console is JSON or off`.

### Step 4: Docs

- `apps/docs/content/configuration.mdx`, `### showStartupMessage`: change "**Default:** `true`" to "**Default:** `true`, or `false` when `consoleFormat` is `'json'` or `useTransportsOnly` or `disableInternalLogger` is `true`", and add one sentence below: set it to `true` to print the message with those settings.
- `apps/docs/content/features/startup.mdx`: in the Configuration table, change the `showStartupMessage` default cell the same way (shortened if the table needs it: "`true`; `false` with a JSON or disabled console"). Add one sentence after the table saying that a JSON or disabled console keeps the message off unless `showStartupMessage: true` is set, so stdout stays machine-readable.

**Verify**: `cd apps/docs && bun run typecheck` → exit 0.

Commit: `docs(startup): give the banner's default with a JSON or quiet console`.

### Last step: full checks

Run `bun run format`, then `bun run check`. It exits 0 with 0 failing tests. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- `__tests__/extensions/start-server.test.ts`, the five tests in Step 1: the three quiet settings, the explicit override, the unchanged default, the no-server case and the presets.
- `bun run check` → 0 fail.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "showStartupMessage ?? true" packages/logixlysia/src/extensions/index.ts` prints nothing
- [ ] `.changeset/startup-banner-respects-quiet-console.md` exists with `'logixlysia': minor`
- [ ] `git diff --name-only 8ef9232..HEAD -- packages/logixlysia/src` lists only `src/extensions/index.ts` and `src/types/config.ts` (under `packages/logixlysia/`)
- [ ] `bun run check` exits 0
- [ ] `git log --format=%B <base>..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- An existing test expects the banner with one of the three quiet settings and no explicit `showStartupMessage`. Report it; it pins the old default.
- A docs page, README or skill example shows the banner together with `consoleFormat: 'json'`, `useTransportsOnly: true` or `disableInternalLogger: true` and no `showStartupMessage: true`.
- A step's verification fails twice after a reasonable fix attempt.

## Maintenance notes

- A new setting that silences or reformats the console should join `quietConsole`.
- `preset: 'dev'` combined with one of the quiet settings still prints the banner, because the preset sets `showStartupMessage: true` and preset values cannot be told apart from the user's after merging. That is intended: `dev` asks for the banner.
- Reviewer: check that a boolean `showStartupMessage` is never overridden, and that the three settings are read with `===` as elsewhere.
