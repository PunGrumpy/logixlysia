# Plan 200: A path glob that ends in `/**` also matches the path before it

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. Your reviewer maintains `plans/README.md`; do not edit it.
>
> **Drift check (run first)**: `git diff --stat bada614..HEAD -- packages/logixlysia/src/sampling/glob.ts packages/logixlysia/__tests__/sampling/glob.test.ts packages/logixlysia/__tests__/plugin/log-filter-paths.test.ts apps/docs/content/features/sampling.mdx apps/docs/content/features/filtering.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `bada614`, 2026-12-06

## Why this matters

`logFilter.include`, `logFilter.exclude`, `logFilter.accessLine` and `sampling.tail.paths` all take path globs compiled by one function. Today `/api/**` compiles to `^/api/.*$`, which does not match `/api` itself. So `include: ['/api/**']` silently stops logging `/api`, `exclude: ['/assets/**']` still logs `/assets`, and `tail.paths: ['/checkout/**']` does not rescue `/checkout`. A probe on `bada614` printed `glob /mcp/** /mcp false` and, with `exclude: ['/assets/**']`, a logged line for `/assets`. Users read `/api/**` as "`/api` and everything under it", and the docs examples read that way too.

## Current state

`packages/logixlysia/src/sampling/glob.ts:45-82`:

```ts
export const globToRegExp = (pattern: string): RegExp => {
  if (hasRepeatedRecursiveWildcards(pattern)) {
    throw new Error(
      'Invalid glob pattern: repeated recursive wildcards (**) can cause performance issues'
    )
  }

  if (hasTooManySingleWildcards(pattern)) {
    throw new Error(
      'Invalid glob pattern: more than two single wildcards (*) in one segment can cause performance issues'
    )
  }

  let source = ''
  let index = 0

  while (index < pattern.length) {
    const char = pattern[index]

    if (char === '*') {
      const crossesSegments = pattern[index + 1] === '*'
      source += crossesSegments ? '.*' : '[^/]*'
      index += crossesSegments ? 2 : 1
      continue
    }

    if (char === '?') {
      source += '[^/]'
      index += 1
      continue
    }

    source += escapeRegExp(char)
    index += 1
  }

  return new RegExp(`^${source}$`, 'u')
}
```

Callers: `packages/logixlysia/src/logger/path-filter.ts`, `packages/logixlysia/src/sampling/access-line.ts` and `packages/logixlysia/src/sampling/index.ts`. All match request pathnames.

Docs, `apps/docs/content/features/sampling.mdx` under `### Path globs`:

```md
| Pattern | Matches                                      |
| ------- | -------------------------------------------- |
| `**`    | Any characters, including `/`                |
| `*`     | Any characters except `/` — one path segment |
| `?`     | A single character except `/`                |

Everything else is literal, and patterns are anchored, so `/v1/users` matches only `/v1/users`.
```

Tests: `packages/logixlysia/__tests__/sampling/glob.test.ts` (unit) and `packages/logixlysia/__tests__/plugin/log-filter-paths.test.ts` (through the plugin).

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

- `packages/logixlysia/src/sampling/glob.ts`
- `packages/logixlysia/__tests__/sampling/glob.test.ts`
- `packages/logixlysia/__tests__/plugin/log-filter-paths.test.ts`
- `apps/docs/content/features/sampling.mdx`
- `apps/docs/content/features/filtering.mdx`
- `.changeset/trailing-globstar-base-path.md` (create)

**Out of scope** (do NOT touch):

- The two guards at the top of `globToRegExp` and their error messages.
- `**` anywhere but at the very end after a `/`. `/a/**/b` keeps its current meaning.
- The callers of `globToRegExp`.

## Git workflow

- You are already on branch `fix/trailing-globstar-base-path` in a worktree created from `origin/main`. Do not create another branch. Do not push. Do not open a pull request.
- Make atomic commits, one per logical unit (for example the failing test and its fix together, the docs separately). Conventional Commits subject plus a short body that says why, like this repository's history: `fix(plugin): keep a request's flush deadline out of onError`.
- No attribution of any kind: no `Co-Authored-By` trailer, no "Generated with" line, and no mention of an AI tool or model in a commit message, a comment, a changeset or the docs.
- Do not name any other logging library in code, comments, tests, changesets, commit messages or docs.
- Comment only a non-obvious why. Do not add a comment that restates the code.
- This plan changes shipped source, so it needs a changeset: create `.changeset/trailing-globstar-base-path.md` with exactly this shape, the bump being `patch`:

  ```md
  ---
  'logixlysia': patch
  ---

  One to three sentences for a user of the library: what they saw before, what they see now.
  ```

## Steps

### Step 1: Write the failing tests

In `glob.test.ts` add a table of cases through `globToRegExp(pattern).test(path)`:

| Pattern   | Path               | Expected          |
| --------- | ------------------ | ----------------- |
| `/api/**` | `/api`             | true              |
| `/api/**` | `/api/`            | true              |
| `/api/**` | `/api/users/1`     | true              |
| `/api/**` | `/apix`            | false             |
| `/api/**` | `/ap`              | false             |
| `/a/**/b` | `/a/b`             | false (unchanged) |
| `/a/**/b` | `/a/x/b`           | true (unchanged)  |
| `/**`     | `/`                | true              |
| `/**`     | `/anything/at/all` | true              |
| `**`      | `/x`               | true (unchanged)  |

In `log-filter-paths.test.ts`, following the file's existing tests, add one case: with `logFilter: { exclude: ['/assets/**'] }` a request to `/assets` writes no line and a request to `/other` writes one.

**Verify**: `cd packages/logixlysia && bun test __tests__/sampling/glob.test.ts __tests__/plugin/log-filter-paths.test.ts` → the `/api` and `/assets` cases fail; the unchanged cases pass.

### Step 2: Compile a trailing `/**` as optional

In `globToRegExp`, when the pattern ends with `/**`, compile that final `/**` to `(?:/.*)?` and everything before it as today. One way: before the loop, detect `pattern.endsWith('/**')`, run the loop over the pattern without those three characters, then append `(?:/.*)?`. Leave the guards above untouched; they run on the full pattern first.

**Verify**: `cd packages/logixlysia && bun test __tests__/sampling __tests__/plugin/log-filter-paths.test.ts __tests__/plugin/access-line-filter.test.ts` → all pass.

### Step 3: Docs

In `sampling.mdx`, after the pattern table's closing sentence, add: a pattern that ends in `/**` also matches the path before it, so `/api/**` matches `/api` and everything under it, and does not match `/apix`. In `filtering.mdx`, if the page explains its `/**` examples in words, make the words agree; if it only links to the sampling page for glob syntax, leave it.

**Verify**: `grep -n "also matches" apps/docs/content/features/sampling.mdx` → one match.

### Step 4: Changeset and full check

The changeset must name the visible change: an `exclude` or `accessLine.exclude` ending in `/**` now also hides the base path, and an `include` or `tail.paths` ending in `/**` now also covers it.

**Verify**: `bun run check` → exit 0, `0 fail`.

## Test plan

- Ten unit cases in `glob.test.ts` and one plugin-level case in `log-filter-paths.test.ts`, as listed.
- Pattern: the existing table-style tests in `glob.test.ts`.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] New cases pass; the `/api` and `/assets` cases failed before Step 2
- [ ] `git diff --stat origin/main` lists only in-scope files

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- A step's verification fails twice after a reasonable fix attempt.
- The change appears to need a file outside the in-scope list.
- `bun run check` fails on a test this plan does not touch and the failure also happens on a clean `origin/main`.
- An existing test asserts that `/x/**` does not match `/x`.
- The change makes either guard at the top of `globToRegExp` reject a pattern it accepted before.

## Maintenance notes

- The compiled tail is `(?:/.*)?`, one optional group with one `.*`, so matching stays linear in the path length. A reviewer should confirm no nested quantifier was introduced.
- A pattern of `/**` alone now also matches the empty string. Request pathnames are never empty.
