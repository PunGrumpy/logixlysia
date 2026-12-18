# Plan 400: The bug report template asks for the runtime, not the browser

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- .github/ISSUE_TEMPLATE`.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: dx · **Depends on**: none
- **Branch**: `improve/p22b-400-bug-report-asks-for-the-runtime`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

`.github/ISSUE_TEMPLATE/bug_report.md` is GitHub's stock template for a web app: steps are "Go to", "Click on", "Scroll down", and it asks for OS and browser. This is a server-side logging plugin whose behaviour depends on the Bun or Node version and the Elysia version (the README says WebSocket logging needs Bun 1.4.4 or later on Elysia 2 rc.5 or later). The one outside bug report, #319, gave only "6.4.0", and every missing fact costs a round trip.

## Scope

In: `.github/ISSUE_TEMPLATE/bug_report.md` only. Keep it a Markdown template (not a YAML form), keep its front matter (`name`, `about`, `title`, `labels: bug`, `assignees`). Out: `feature_request.md`, labels, any workflow.

## Steps

1. Rewrite the body. Ask for: what happened and what was expected; a minimal reproduction (a code block with the `logixlysia({...})` call and the route); versions of logixlysia, Elysia, and Bun or Node; the operating system only as an optional line; the log output or error. Tell the reporter to remove secrets from config and logs before pasting. Drop the browser, screenshots and click steps.
2. Keep it short enough to fill in within two minutes: no more than about 30 lines.
3. `bun run lint` exits 0 (the formatter checks Markdown).

No changeset: nothing shipped changes. One commit: `docs(github): ...`.

## Delivery

Follow the Delivery section of `plans/390-trace-and-span-ids-are-not-masked-as-cards.md`. It is the same for every plan in this set.
