---
'logixlysia': patch
---

A handler can answer with what `app.handle()` returned for another route. With `requestId` on, the client then got the id of that inner request, while the line of its own request had another one. It now gets its own. This needs the plugin mounted on the app.
