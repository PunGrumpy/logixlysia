---
'logixlysia': patch
---

A handler can answer with what `app.handle()` returned for another route. With `requestId` on, the client then got the id of that inner request, while the line of its own request had another one. It now gets its own, unless the app runs with `aot: false` or has the plugin inside `group()` or `guard()`.
