# Plan 379: The video's font loader holds the render once

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat e0fb5114..HEAD -- packages/video/src/lib/fonts.tsx`. On a change, compare the excerpts below with the live files; a mismatch is a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tech-debt
- **Planned at**: commit `e0fb5114`, 2026-12-17

## Why this matters

react-doctor 0.9.23 reports two errors in the repository, both on one line: `no-ref-current-in-render` and `remotion-stable-delay-render-handle`. `Fonts` calls `delayRender` while it renders and keeps the handle in a ref. If React discards that render, the handle is never released and Remotion times out.

## Current state

`packages/video/src/lib/fonts.tsx`:

```tsx
export const Fonts = () => {
  const handleRef = useRef<number | null>(null)
  if (handleRef.current === null) {
    handleRef.current = delayRender('fonts')
  }
```

An effect then loads the fonts and calls `continueRender(handle)` through `waitForFonts`. Remotion exports `useDelayRender` (`node_modules/remotion/dist/cjs/use-delay-render.d.ts`), which returns `delayRender`, `continueRender` and `cancelRender`.

## Scope

**In scope**: that file. **Out of scope**: the rest of the video, adding react-doctor as a dependency or a CI job.

## Steps

1. Use `useDelayRender()` and a lazy `useState` initializer for the handle. Drop the ref and its null checks. Keep the cleanup.
2. **Verify**: `npx -y react-doctor@0.9.23 packages/video -y --no-telemetry --no-supply-chain --no-cache` reports no errors.
3. **Verify** the video still renders a frame with its fonts: render one still with the package's Remotion CLI to a scratch directory, once on `origin/main` and once on the branch, and compare them.

## Done criteria

- [ ] react-doctor reports no errors in `packages/video`
- [ ] `bun run check` exits 0 from the repository root
- [ ] `git status --short` and `git diff --stat origin/main` list no file outside the scope

## STOP conditions

- Remotion cannot render a still on this machine: report it and say the visual check was skipped.
- A verification fails twice after a reasonable fix.

## Maintenance notes

None.

## Git workflow

- Branch `improve/p21b-379-video-fonts-hold-the-render-once` from `origin/main`. Conventional Commits subjects such as `fix(output): handle empty log paths`, one commit per logical change.
- No AI credit and no trailers in any commit. Do not push or open a pull request. Never force-push.
- A change to `packages/logixlysia/src` needs `.changeset/<slug>.md` with the front matter line `'logixlysia': patch` and one or two plain sentences for the changelog.
