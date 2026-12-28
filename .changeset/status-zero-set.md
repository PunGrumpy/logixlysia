---
'logixlysia': patch
---

A route that sets `set.status = 0` is logged as `ERROR` with the `500` the client gets. With `aot: false`, and in `group()`, `guard()` and modules that each mount the plugin, the line was `INFO` with the status `0`. On Elysia 2.0.0-rc.13, a `Response.error()` thrown in a module next to another that mounts the plugin was logged that way too.
