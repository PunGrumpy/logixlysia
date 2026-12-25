---
'logixlysia': patch
---

An app can assign one headers object to `set.headers` from every request, in a hook before the plugin. One `log.discard()` then hid the line of every later request, and with `requestId` on they all got the id of the first. Each request now has its own line and id. Only an answer that the app itself builds from that same object, such as `new Response('hi', { headers: shared })`, can still carry the id of the first request. An error in a module that mounts its own plugin also got two lines when a hook before the module assigned `set.headers`, and now gets one.
