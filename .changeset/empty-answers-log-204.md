---
'logixlysia': patch
---

A request that ends without a response is logged with the `204` the client gets, not with `200`. On Elysia 1.x this happens when a `beforeHandle` returns `null`, for example from a cache that has no entry.
