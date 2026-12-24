---
'logixlysia': patch
---

An app can answer a request with what its own `app.handle()` returned for another route. With `requestId` on, the client then got the id of that inner request, while the line of its own request had another one. It now gets its own when a handler or a `beforeHandle`, `afterHandle` or `mapResponse` hook answers that way, unless the app runs with `aot: false` or has the plugin inside `group()` or `guard()`.
