---
'logixlysia': patch
---

With `aot: false`, a request whose handler sets `set.status` to `null` is logged with the `500` the client gets. The line said `200`.
