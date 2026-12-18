# Plan 401: `bun run check` says when it runs on a Bun other than the pinned one

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- package.json scripts AGENTS.md .github/CONTRIBUTING.md`.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: dx · **Depends on**: none
- **Branch**: `improve/p22b-401-check-says-when-bun-is-not-the-pinned-version`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

The root `package.json` pins `packageManager: bun@1.3.14`, and CI installs that version. Nothing checks it locally: on a machine with Bun 1.4.5, `bun run check` runs on 1.4.5 without a word, although `devEngines` says `onFail: download`. The two versions differ in ways the tests see. The last pass recorded three: a stop-handler test that passed on 1.4.4 and hung on 1.3.14, a refused connection named `ConnectionRefused` on one and `ECONNREFUSED` on the other, and a cut stream that writes its access line on only one of them. A contributor, or an agent told only "`bun run check` must exit 0", gets a green local run that CI then fails.

## Current state

Root `package.json` scripts:

```json
"check": "bun run lint && bun run typecheck && bun run test",
"lint": "ultracite check && bun scripts/check-changeset.ts && bun scripts/sync-lockfile-versions.ts --check",
```

`scripts/` holds `check-changeset.ts` and `sync-lockfile-versions.ts`; read one for the house style of a script (plain `process.stderr.write`, `process.exit`). Find where the scripts' tests live with `grep -rn "check-changeset" --include='*.test.ts' . --exclude-dir=node_modules | head`. `AGENTS.md` is three lines. `.github/CONTRIBUTING.md` describes local setup.

## Scope

In: one new file under `scripts/`, the `check` script line in the root `package.json`, a test for the new script next to the existing script tests, `AGENTS.md`, `.github/CONTRIBUTING.md`. Out: `devEngines`, `packageManager`, any workflow, the `lint` script, `turbo.json`.

## Steps

1. Test first: the script's comparison as a pure function. Same version: silent. Different version: one message that names both versions and says how to run the pinned one (`bunx bun@<pinned> run check`, after checking that this command works on this machine; if it does not, give the command that does). No `packageManager` field or one that is not Bun: silent.
2. Add the script and run it first in `check`. It **warns on stderr and exits 0**. A hard failure would block everyone who has a newer Bun and no way to install another one; CI stays the gate.
3. `AGENTS.md` and `CONTRIBUTING.md`: one sentence each saying CI runs the pinned Bun and a local run on another version can differ.
4. Show the output of `bun run check` on this machine's Bun in the report (the first lines are enough).

No changeset: nothing shipped changes. Commits: `chore(scripts): ...`, then `docs: ...`.

## Delivery

Follow the Delivery section of `plans/390-trace-and-span-ids-are-not-masked-as-cards.md`. It is the same for every plan in this set.
