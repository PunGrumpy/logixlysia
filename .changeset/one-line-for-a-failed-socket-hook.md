---
'logixlysia': patch
---

With `aot: false`, a WebSocket hook that is wrapped with `wrapWs` and throws gets one `ERROR` line. The plugin also wrote a `500` line for the upgrade request, which the client had seen answered with `101`. A hook that is not wrapped is still logged that way.
