---
'logixlysia': patch
---

An app that logged a WebSocket line through `wrapWs` no longer stays in memory after its server has stopped and its logger is closed. This matters to a process that builds many apps, such as a test suite. On Elysia 1.x an app started with `app.listen()` still stays, because of a `beforeExit` listener of Elysia's own. Bun 1.3 keeps every server that was started, and its app with it.
