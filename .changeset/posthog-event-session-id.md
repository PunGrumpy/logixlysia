---
'logixlysia': minor
---

`createPostHogTransport` takes a `sessionIdField` option, as `createPostHogLogsTransport` does, with the same default `context.sessionId`. The value it resolves is sent as the event's `$session_id` property, so an event links to its PostHog session replay when the frontend's session id is merged into the request context.
