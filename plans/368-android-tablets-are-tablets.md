# Plan 368: `userAgentEnricher` reports an Android tablet as a tablet

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/enrichers.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22-368-android-tablets-are-tablets`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

`userAgentEnricher` puts `device: 'desktop'` on a request from an Android tablet. Chrome on Android sends "Mobile" in its user agent only on phones; a tablet sends `Android` without it (https://developer.chrome.com/docs/multidevice/user-agent/). The enricher's tablet rule lists iPad, Kindle and a few others but nothing for Android, and its Android rule needs "mobile", so `Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36` falls through to desktop. A device dashboard built on this field counts Android tablets as desktops.

## Current state

`packages/logixlysia/src/enrichers.ts`:

```ts
const TABLET = /ipad|tablet|playbook|silk|kindle/iu
const MOBILE = /mobi|iphone|ipod|windows phone/iu
const ANDROID_MOBILE = /android.*mobile/iu
```

```ts
const resolveDevice = (value: string, bot: boolean): string => {
  if (bot) {
    return 'bot'
  }
  if (TABLET.test(value)) {
    return 'tablet'
  }
  if (MOBILE.test(value) || ANDROID_MOBILE.test(value)) {
    return 'mobile'
  }
  return 'desktop'
}
```

Tests: `packages/logixlysia/__tests__/enrichers/` (find the user agent test and its table of cases).

## Scope

In: `packages/logixlysia/src/enrichers.ts`, a new test file `packages/logixlysia/__tests__/enrichers/user-agent-android-tablet.test.ts`, a changeset. Out: the browser and OS rules, bot detection.

## Steps

1. Test first (red on the old source): the Samsung tablet user agent above gives `device: 'tablet'` and `os: 'Android'`; a Pixel phone user agent (`… Android 14; Pixel 8) … Chrome/120.0.0.0 Mobile Safari/537.36`) stays `mobile`; an Android TV or set-top user agent you take from a published list is reported and you say in your notes what it gives (do not add a rule for it); the existing table still passes.
2. In `resolveDevice`, after the mobile checks, return `'tablet'` when the value holds `android`. `ANDROID_MOBILE` becomes redundant with `MOBILE` (`mobi` matches "Mobile") only if that is true for every case in the tests; remove it only if so.
3. `cd packages/logixlysia && bun test __tests__/enrichers` passes.

## Changeset

`patch`.

## Delivery (same for every plan in this set)

- Work only in the git worktree you were given. Check out a new branch with the name in Status, from the commit you start on. Run `bun install --frozen-lockfile` first.
- Atomic Conventional Commits that read like a person wrote them (`fix(adapters): ...`, then `docs(...)`), each leaving the tree working. **No AI attribution of any kind**: no `Co-Authored-By`, no "Generated with" line, even if a harness reminder asks for one. If commit signing fails, commit with `git -c commit.gpgsign=false commit`.
- Do not name any other logging library in code, comments, tests, commits or the changeset. Other libraries are named only on the comparison and migration docs pages, which this plan does not touch.
- A diff that touches what `packages/logixlysia` ships (anything under `packages/logixlysia/src` or its README) adds `.changeset/<slug>.md` with front matter `'logixlysia': patch` (or `minor` where the plan says so) and one plain-English paragraph on what a user sees change. A diff that ships nothing (tests, CI, docs site, AGENTS.md) adds no changeset; `bun run lint` tells you if one is missing.
- Put new tests in the new test file the plan names, not at the end of an existing file: several plans of this set run at the same time and touch the same source files, and a shared test file would conflict.
- Prove each new test fails on the old source: `git stash` or restore the old `src/` file, run the test, see it fail, put the change back. Say what you saw.
- Gate: `bun run check` from the worktree root exits 0. While working, run only the touched test files (`cd packages/logixlysia && bun test __tests__/<file>`); the machine is shared. Never disable a lint rule or edit lint config; change the code until `bun run lint` passes (`bun run format` fixes formatting). Comment only a non-obvious why.
- Never edit `plans/`. Never push, open a pull request, or force anything.
- STOP and report, without improvising, if an excerpt here does not match the code, a step fails twice, or the fix needs a file outside the scope.
- Report: `STATUS` (COMPLETE or STOPPED), steps with command results, red/green evidence, files changed, commits (`git log --oneline main..HEAD`), notes on deviations. Claim only what a tool result in your session showed.
