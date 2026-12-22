# Plan 431: a URL in free text hides a password that holds `@`, and an IPv4 host

> **Drift check (run first)**: `git diff --stat a21fd8e7..HEAD -- packages/logixlysia/src/utils/redact.ts apps/docs/content/configuration.mdx`. If a file here changed, compare the excerpts below with the code before you start. A mismatch is a STOP condition.

## Status

- **Priority**: P1 · **Effort**: S · **Risk**: LOW · **Category**: security · **Depends on**: 430 (same file)
- **Branch**: `improve/p24-431-a-url-in-text-hides-its-whole-password-and-its-address`
- **Planned at**: commit `a21fd8e7`, 2026-12-22

## Why this matters

A DSN is often quoted in a driver's error. When the password holds a raw `@`, which `new URL()` accepts, only the part before the first `@` is masked: `postgres://app:p@REST@localhost:5432/db` becomes `postgres://app:[REDACTED]@REST@localhost:5432/db`, in `message`, `error.message` and `stack`. With a dotted host the email rule hides the rest by luck; with `localhost` or a Docker or Kubernetes service name it stays.

An IPv4 address right after `://` is never masked, although the docs say addresses are masked wherever they appear in a string: `fetch http://10.0.0.5:3000/x failed; peer 10.0.0.5` keeps the first and hides the second.

## Current state

`packages/logixlysia/src/utils/redact.ts` (~line 25 and ~102):

```ts
const IPV4_REGEX =
  /(?<![\w/.])(?:(?:25[0-5]|...

const URL_PASSWORD_REGEX =
  /(?<prefix>:\/\/(?=(?<user>[^\s/?#@:]*))\k<user>:)(?=(?<password>[^\s/?#@]+))\k<password>@/gu
```

The `/` in the IPv4 lookbehind is there so a version in a user agent (`Chrome/120.0.0.0`) is kept. The name in a lookahead followed by a back reference stops backtracking; the comment on `QUERY_NAME_REGEX` says why. The `redactString` order is: keys, caller patterns, URL password, email, IPv4, IPv6 and so on. A password with a raw `/`, `#` or `?` in it is a known limit and stays one.

## Scope

In: `packages/logixlysia/src/utils/redact.ts` (the two patterns and their calls), `packages/logixlysia/__tests__/utils/redact.test.ts`, a changeset. `configuration.mdx` only if a sentence there becomes wrong.

Out: the request URL path (`redactUrl…` functions), the name rules, IPv6.

## Steps

1. Commit 1, the password. Tests: one and two raw `@`, host `localhost`, a dotted host, an IPv6 host, an empty user (`redis://:p@ss@cache:6379`), a password already partly replaced by an earlier rule (it holds `[REDACTED]`), two URLs in one string, an email after the URL in the same sentence (`postgres://u:p@db/x contact ops@example.com` keeps `/x contact`). The password runs to the last `@` before `/`, `?`, `#` or white space.
2. Commit 2, the address. Allow an address right after `://` or after the `@` of a URL. Keep `Chrome/120.0.0.0`, `/v/1.2.3.4` and `node/10.0.0.1` as they are.
3. Time both patterns on 200,000 and 400,000 characters of `://a:`, of `@`, of `x@` after `://u:`, and of a long Thai word. Doubling the length must about double the time. Put the numbers in the report.

## Changeset

Patch, one file per commit.

## STOP conditions specific to this plan

- A timing in step 3 grows with the square of the length.

## Maintenance notes

Any new rule that reads the authority of a URL in text should reuse the last `@` rule.

## Delivery

1. Branch from the latest `origin/main` under the name in Status, in your own worktree. Never touch the main checkout.
2. Tests first: write them, see them fail on `main`'s source for the reason this plan gives, then fix.
3. Atomic Conventional Commits, each one green. No AI attribution in a commit, a changeset, a comment or a pull request.
4. A change under `packages/logixlysia/src` or its README adds `.changeset/<slug>.md` with a patch or minor bump, written for a user of the package.
5. Match the code around you. Comment only a reason that is not obvious. Fix a lint error in the code; never disable a rule or edit the lint config.
6. Run the full check (lint, typecheck, build, tests, coverage) before you report. Do not push, open a pull request or edit `plans/`; the reviewer does that.

## STOP conditions

Stop and report, do not improvise, when an excerpt here does not match the code, when a check fails twice after a reasonable fix, when the fix needs a file outside the scope, or when a condition named in this plan comes true.
