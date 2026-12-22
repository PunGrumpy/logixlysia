---
'logixlysia': patch
---

With `useAsyncLocalStorage: true` on Bun 1.3, a request that returned or threw a `Response`, or answered with an event stream, is no longer kept in memory after it finishes.
