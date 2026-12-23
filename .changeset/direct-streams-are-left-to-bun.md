---
'logixlysia': patch
---

On Bun before 1.4, a `Response` over an async generator or a `type: 'direct'` stream, sent as `text/event-stream` or `application/x-ndjson`, no longer takes the server down. The plugin read such a body to see where it ends. When the body failed, Bun ended the whole process, and when it waited between two chunks, the process stopped answering. When a server receives the request, the plugin now leaves these bodies to Bun, so the client gets the answer it gets without the plugin, and the line is written when the response is created. Nothing changes on Bun 1.4, or for a request without a `host` header that you build yourself and pass to `app.handle()`.
