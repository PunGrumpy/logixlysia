---
'logixlysia': patch
---

A `context.userId` that `autoRedact` or `redactKeys` masked is no longer sent as the user. Sentry, Datadog and OTLP get no user attribute for it, and a PostHog event takes the path for events without a user instead of filing every masked request under one person called `[REDACTED]`. A masked session id is no longer sent to PostHog either.
