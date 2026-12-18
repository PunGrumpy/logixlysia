---
'logixlysia': patch
---

With `issues: true`, a Sentry issue now shows the route it came from, such as `GET /orders/:id`, as its transaction, and its exception is marked `handled: true`, so the `error.handled` filter tells errors the server answered with a 5xx apart from crashes.
