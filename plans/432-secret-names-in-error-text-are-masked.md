# Plan 432: `autoRedact` masks `password=…` and `"client_secret":"…"` inside an error message

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/utils/redact.ts apps/docs/content/configuration.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P2 · **Effort**: M · **Risk**: MED (a scan on the error path; prose must stay readable) · **Category**: security · **Depends on**: 431 (same file)
- **Branch**: `improve/p24-432-secret-names-in-error-text-are-masked`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

Error text often quotes what failed: `upstream 400 body: {"client_secret":"…"}` or `invalid dsn host=db user=app password=…`. Neither has a `?`, `&`, `;` or `#` before the name, so nothing is masked. With `preset: 'prod'` the value reaches `message`, `error.message` and `stack` on the console, in the file and in every transport. An earlier pass left this open as a known limit; it did not reject it.

## Current state

`maskSensitiveQueryValues` in `packages/logixlysia/src/utils/redact.ts` (~line 1195) runs last in `redactString` and only reads a name after a separator, or first in text that holds a `&`. `isSensitiveQueryName` decodes the name and calls `isSensitiveKey`. `redactString` runs on every string in a record, so a new rule there costs on the hot path. The walker in the same file handles an `Error` (its `message`, `stack`, `cause`), and a normalised error record; read how it reaches those strings before you choose where to call the new rule.

## Scope

In: `packages/logixlysia/src/utils/redact.ts`, `packages/logixlysia/__tests__/utils/redact.test.ts`, one end-to-end test in `__tests__/plugin/`, point 2 of the `autoRedact` section in `apps/docs/content/configuration.mdx`, a changeset.

Out: strings that are not error text (an ordinary message or a context value keeps today's rules), `desertant.ts`, `store.pino`.

## Steps

1. Decide where error text enters: the `message` and `stack` of an `Error` and of a normalised error at any `cause` depth, and the line message when it repeats the error's message. If the line message cannot be told apart from an ordinary one, mask it the same way only when the record has an `error`, and say so.
2. Mask the value of `name=value` and `name = value` where the name starts after white space, a quote, `(`, `,`, `{` or the start of the text, and of `"name": "value"` and `\"name\":\"value\"` (JSON inside a string). A bare value ends at white space, `,`, `;`, `&`, `"`, `'`, `)` or `}`; a quoted one at its closing quote, with escapes. Only names `isSensitiveKey` knows, `redactKeys` included.
3. Keep these as they are, each in a test: `password: must be at least 8 characters`, `invalid token = expected ")"` (say what you chose and why), `Unexpected token < in JSON`, `secret is required`, `token expired`, `{"hasPassword":true}`, `{"token":null}`, `if (token === undefined)`, and a stack frame such as `at check (/app/token=1/x.ts:3:9)`.
4. Time the rule on a 200,000 character message of `a=`, of `"a":"`, and of spaces, and a normal 5xx record before and after. It must be linear.
5. Docs: one sentence in point 2 that names both forms.

## Changeset

Patch. One example of each form.

## STOP conditions specific to this plan

- One of the plain sentences in step 3 can only be kept by giving up a form in step 2: report the trade-off.
- A normal 5xx record gets more than about 10% slower to redact.

## Maintenance notes

The rule covers error text only. Widening it to every string needs its own look at false positives.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
