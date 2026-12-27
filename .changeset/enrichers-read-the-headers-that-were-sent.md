---
'logixlysia': patch
---

An enricher now reads the response headers under the lower-case names the client gets for every request. With `aot: false`, inside `group()` or `guard()`, in a second module that mounts its own plugin, and for a generator handler anywhere, it got the names as the handler had written them. When a handler wrote `X-Cache` or `Set-Cookie`, the documented `headers['x-cache']` and `headers['set-cookie']` were missing there. So were all the headers of an object that the handler assigned to `set.headers`. On Elysia 2 it also gets every cookie of `set.headers` next to one of the `Response`.
