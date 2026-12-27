---
'logixlysia': patch
---

A request costs a few percent less CPU time on Elysia 1.4. The published build made Elysia wait for two hooks of the plugin on every request, although neither waits for anything. In a handler that calls `app.handle()` on an app with the plugin inside `group()` or `guard()`, `useLogger()` now returns the handler's own logger again afterwards, as the request context page says. An error that a `function*` handler throws before its first `yield` reached `onError` only because of that wait. Elysia 1.4 passes it on when the route has an async hook or the handler is an `async function*`, and answers with a bare 500 otherwise, with this plugin as without it.
