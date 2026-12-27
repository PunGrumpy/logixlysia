---
'logixlysia': patch
---

A WebSocket `open` hook wrapped with `wrapWs` that throws gets one `ERROR` line. The line of its upgrade request, which the client had seen answered with `101`, carried the same error, and now stays at `INFO`.
