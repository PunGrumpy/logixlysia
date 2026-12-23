---
'logixlysia': patch
---

An app can freeze `set.headers` with `requestId` on. The plugin threw when it wrote the id, so the client got that error in place of the app's answer, or the request got no line.
