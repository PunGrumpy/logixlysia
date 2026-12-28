---
'logixlysia': patch
---

A handler that returns or throws `Response.error()` is logged as `ERROR` with the `500` the client gets. The line was `INFO` with the status `0`, which is no HTTP status. Bun 1.3 does send the `0`, which a client cannot read, and the line has the `500` there too.
