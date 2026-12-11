---
'logixlysia': minor
---

`createSentryTransport({ issues: true })` also sends each server error to Sentry as an error event, so it opens an Issue with its stack trace and can trigger an issue alert, without a Sentry SDK. An event is sent for an `ERROR` record with an `error` field and a status of 500 or more, or no status; a 4xx never sends one. It is off by default.
