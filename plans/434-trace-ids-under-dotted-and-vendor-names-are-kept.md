# Plan 434: a trace id under `dd.trace_id` or `x-b3-traceid` is not masked as a card number

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/utils/redact.ts apps/docs/content/configuration.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P3 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: 432 (same file)
- **Branch**: `improve/p24-434-trace-ids-under-dotted-and-vendor-names-are-kept`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

A 64-bit decimal id can pass the card check. `trace_id` is exempt, but the exemption compares the whole name, while the sensitive name rule also reads the last part of a joined key. Over 20,000 random 63-bit decimal ids, 2.58% were masked under each of `dd.trace_id`, `dd.span_id`, `trace.id`, `span.id`, `x-datadog-trace-id` and `x-b3-traceid`, and none under `trace_id`. A masked id no longer links the line to its trace.

## Current state

`packages/logixlysia/src/utils/redact.ts` (~line 1320): `ID_KEYS` holds `parent-span-id`, `span-id`, `trace-id`; `isTraceId` tests the value's shape first (`ID_REGEX`), then `keys.has(name.normalized) || keys.has(name.normalizedWithoutAcronyms)`. `leafOfKey` (~line 290) returns the last part of a key joined by `.`, `[ ]` or `:`.

## Scope

In: `packages/logixlysia/src/utils/redact.ts` (`isTraceId`, `ID_KEYS`), `packages/logixlysia/__tests__/utils/redact.test.ts`, the sentence on trace ids in `configuration.mdx`, a changeset.

Out: `redactKeys` and `redactPatterns`, which still apply to an id; the card pattern.

## Steps

1. Exempt a value with an id's shape when the last part of a joined key is one of `ID_KEYS`, when the key is exactly `trace.id`, `span.id` or `parent.id` behind any prefix (`transaction.trace.id`), or when the name is `x-datadog-trace-id`, `x-datadog-parent-id`, `x-b3-traceid`, `x-b3-spanid` or `x-b3-parentspanid`.
2. A card number under `order.id`, `user.id` or `payment.trace` is still masked. Use a fixed id that passes the card check, not random ones.
3. Docs: name the dotted and vendor forms in the existing sentence.

## Changeset

Patch.

## STOP conditions specific to this plan

- `isTraceId` gets slower for a value that does not have an id's shape. The shape check stays first.

## Maintenance notes

A new vendor header goes in the list of names, not in a pattern.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
