# Plan 336: The home page's sampling demo replays lines of the request that failed

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- apps/docs/components/home`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

The demo shows `GET /api/items`, `/api/items/7` and `/api/cart` coming back as `replayed` when `POST /checkout` fails. Tail sampling works per request: a failure brings back only the lines that same request logged. Someone who sets a low `INFO` rate on the strength of this picture expects context that will not be there in an incident.

## Current state

- `apps/docs/components/home/features.astro:156-213` `samplingRows`: three rows with other paths tagged `replayed`, then `/checkout` 500 tagged `tail match`. The table's own `aria-label` (line 337) already says "replays every line from that request". `sampling-row.astro` renders a row; the script near line 540 dims rows marked `sampled`, then restores all of them.
- Behaviour (probed, `head: { INFO: 0 }, tail: { status: 400 }`): `/a`, `/a`, `/boom` writes only `/boom`.
- `apps/docs/content/features/sampling.mdx` describes the rule. A line a handler logs itself shows `-` for status and carries a message.
- `apps/docs/components/home/footer.astro:15` labels a link `Migrate from evlog`. The maintainer's rule is that the other library is named only on the comparison and migration pages.

## Scope

**In scope**: files in `apps/docs/components/home/`. **Out of scope**: content pages, the route slug, other demos.

## Steps

1. Make the replayed rows lines of the same `POST /checkout` request (INFO lines a handler logged, status `-`, increasing durations below 87ms, a short message if the layout has room without wrapping at 375 px). Keep one unrelated request that is dropped and stays dropped when the tail matches. Update the animation so that row never comes back, and make the no-motion state show the final result.
2. Rename the footer link's label so it does not name the library; keep the `href`.

**Verify**: run the plugin with the demo's config and confirm the same lines appear; `bun run check` and `bun run build` exit 0; look at the built page at 1280 px and 375 px in light and dark and attach screenshots to your report.

## STOP conditions

- The rows cannot show a message without horizontal overflow at 375 px. Use the path column's existing truncation, or leave the message out, and say so.

## Git workflow

- Branch `improve/p20c-336-home-page-sampling-demo-shows-one-request` from `origin/main`. Conventional Commits subjects, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
