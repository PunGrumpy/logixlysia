---
'logixlysia': minor
---

With `requestId` on, the `WebSocket opened`, `WebSocket message` and `WebSocket closed` lines carried only `wsId`, so nothing tied a connection to the upgrade request that opened it. Each lifecycle line now carries the upgrade request's `requestId` as well.
