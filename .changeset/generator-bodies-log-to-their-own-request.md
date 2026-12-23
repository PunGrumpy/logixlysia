---
'logixlysia': patch
---

With `useAsyncLocalStorage: true`, `useLogger()` in the body of a generator handler now always belongs to its own request. On Elysia 1.4, with `aot: false` or with the plugin mounted inside `group()` or `guard()`, it wrote into another request that ran at the same time, or wrote nothing.
