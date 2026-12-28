---
'logixlysia': patch
---

With head sampling on, a line that an `onRequest` hook writes with `store.logger` before `.use(logixlysia())` is now kept or dropped with the rest of its request. It had a roll of its own, so with `INFO: 50` about half of the requests showed that line alone or everything but that line. `sampling.tail` now brings it back too when the request fails. With `aot: false`, or with the plugin inside `group()` or `guard()`, head sampling keeps only one such line with its request. Several are still rolled one by one, and the request takes the roll of the last.
