---
'logixlysia': patch
---

A field that holds an empty object, such as `context.prefs: {}`, now reaches the vendors that take flat attributes (ClickHouse, HyperDX, OTLP, PostHog, Sentry). It is sent as the text `{}`, the way an empty array is sent as `[]`. It was left out before.
