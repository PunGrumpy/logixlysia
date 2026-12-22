# Security model

This file describes who and what logixlysia trusts, so security reviews and scans judge findings against it. To report a vulnerability, see `SECURITY.md`.

## System overview

Logixlysia is a request-scoped logging plugin for Elysia, published to npm from `packages/logixlysia`. It runs inside the downstream app's process and writes request data to the terminal, files and custom transports.

## Components

| Component  | Code                  | Distribution surface |
| ---------- | --------------------- | -------------------- |
| logixlysia | `packages/logixlysia` | npm package          |
| CI/release | `.github/workflows/*` | npm package          |

## Assets

- Downstream apps' logs and whatever they contain (headers, bodies, user data).
- Integrity of the published `logixlysia` package and its release workflow.

Critical assets across the maintainer's projects, in the maintainer's words: secrets in CI of action users (Cursor API key, `GITHUB_TOKEN`); root privileges and network config on Macs running Peony; integrity of published npm packages and releases; pigo API availability; and the data of downstream apps that use the libraries (logs, vectors, LINE messages).

## Trust boundaries and entry points

- **Request data → logs**: request headers, bodies, query, client IP and context set with `mergeContext` reach every sink. `autoRedact` is the control for secrets; gaps let secrets land in logs.
- **Logs → readers**: terminal output and the context tree print request-controlled text, so ANSI or newline injection can forge or hide lines.
- **File sink**: file paths and rotation run with the app's permissions.
- **Release**: `release.yml` publishes to npm.

## Attackers that matter

- End users of a downstream app, who control request data.
- A supply-chain attacker targeting the release workflow or npm publish.

## Existing controls

- `autoRedact` masks sensitive keys, signatures and session ids among them, and checks each `name=` pair after `?`, `&`, `;` or `#` in any logged string by the same key names, which covers a query, a path parameter, a fragment and a URL nested in another parameter's value. A string that starts with `name=` and holds a `&`, such as a form body, has its first pair checked as well.
- Disclosure through private advisories (`SECURITY.md`).
- `redactPatterns` adds value patterns that `autoRedact` masks in every string a record carries, on top of the built-in patterns for emails, IP addresses, Luhn-valid card numbers, IBANs, JWTs, the password part of a URL, `Bearer`/`Basic` credentials, API keys with a well-known prefix (GitHub, npm, Anthropic, OpenAI project keys, Stripe live keys, Slack tokens that start with `xoxa-`, `xoxb-`, `xoxp-` or `xapp-`, AWS access key ids) and PEM private key blocks. Private key blocks and those API keys are masked first. In a string that holds one, each of the `redactPatterns` is also matched on the string as it was logged, so a pattern that covers a key and the text beside it masks all of it. A private key block ends on an end line that ends in `PRIVATE KEY-----`, and a private key header with no such end line masks the rest of the string.
- A failed validation's payload (`found`/`errors`) is logged only with `logErrorPayload: true`.
- The query string is stripped from the URL sent to transports and written to the log file unless `logQueryParams` is on.
- Adapter endpoints must use `http:` or `https:`, and adapter requests do not follow redirects (`redirect: 'manual'`): a redirect fails the batch and is not retried.
- Credentials in an endpoint URL are sent as a Basic `Authorization` header and removed from the request URL.
- An error from a failed send never carries the endpoint URL: a network failure is reported as `request failed` with its code, without the runtime's original error.
- Before a text sink prints request-controlled text (`sanitizeLogText`), line breaks and tabs are escaped. The line and paragraph separators (U+2028, U+2029), the bidirectional marks and controls (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069), the zero-width space, the word joiner and the byte order mark are written as visible `\u` escapes in lowercase hex, such as `\u202e`. Other control characters, including the escape that starts an ANSI sequence, are removed.
- An inbound request id is used only when it matches `^[A-Za-z0-9._-]{1,128}$`; otherwise a new one is generated.
- Log files are created with mode `0o600` unless `logFileMode` says otherwise.
- Path globs reject repeated `**` and more than two `*` per segment, and a pathname longer than 2048 characters is not matched, so a request path cannot make matching slow.
- Nesting depth is capped: the context tree expands `contextDepth` levels (2 by default), serialization and redaction stop at 64 levels, and an error's cause chain is followed at most 3 levels.

## Out of scope

- `apps/docs` (docs site), `packages/bench`, `packages/video`.
- Across the maintainer's projects: docs and marketing sites, and bench and video packages.
