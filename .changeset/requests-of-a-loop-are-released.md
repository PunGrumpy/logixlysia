---
'logixlysia': patch
---

With `useAsyncLocalStorage: true` and `aot: false`, code that calls `app.handle()` in a loop, such as a queue worker, kept every request it had sent in memory until the loop ended. Each one is now released when it finishes.
