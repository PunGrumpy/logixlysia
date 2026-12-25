---
'logixlysia': patch
---

`flushLogixlysia(options)` right after `app.handle()` now also sends the line of a request that a hook answered, or that failed with an error that has its own `toResponse()`, with `aot: false` and inside `group()` or `guard()`. Elysia lets the plugin write those lines a moment after the answer, so the flush missed them. With `aot: false` it still misses the first request of a process if an `onRequest` registered before the plugin answers it, or if its body does not parse and its route is in a second module that mounts its own plugin.
