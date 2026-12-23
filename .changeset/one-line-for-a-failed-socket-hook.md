---
'logixlysia': patch
---

With `aot: false`, a WebSocket hook that throws gets one `ERROR` line. The plugin also wrote a `500` line for the upgrade request, which the client had seen answered with `101`.
