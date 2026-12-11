---
'logixlysia': patch
---

With `useAsyncLocalStorage: true`, a handler that calls another app through `app.handle()` or `mount()` keeps its own `useLogger()` logger when the inner app runs the plugin inside `group()` or `guard()`. Before, the handler's next `useLogger()` line was lost. On Elysia 1.4, an inner app with `aot: false`, an inner handler that awaits, or an inner request that ends in an error still leaves the inner request's logger in place; the request-context page says so.
