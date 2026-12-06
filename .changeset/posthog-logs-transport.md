---
'logixlysia': minor
---

`logixlysia/posthog` now exports `createPostHogLogsTransport`, which sends logs to PostHog Logs over OTLP (`{host}/i/v1/logs`) instead of capturing them as events. A log carrying `context.userId` is linked to that PostHog person and one carrying `context.sessionId` to its session replay; `distinctIdField` and `sessionIdField` choose other fields. `createPostHogTransport` is unchanged.
