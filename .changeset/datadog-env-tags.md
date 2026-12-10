---
'logixlysia': minor
---

The Datadog adapter now tags logs from `DD_ENV`, `DD_VERSION` and `DD_TAGS`. An app with these variables set used to send no `ddtags` unless it passed the `tags` option; it now sends `env`, `version` and the `DD_TAGS` entries, and the `tags` option still wins per key.
