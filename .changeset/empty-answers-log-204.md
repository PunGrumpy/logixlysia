---
'logixlysia': patch
---

With the plugin mounted on the app, a request that ends without a response is logged with the `204` the client gets, not with `200`. On Elysia 1.x this happens when a `beforeHandle` returns `null`, for example from a cache that has no entry. Inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line still says `200`.
