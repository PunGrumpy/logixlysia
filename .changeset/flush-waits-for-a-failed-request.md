---
'logixlysia': patch
---

`flushLogixlysia` right after `app.handle()` now sends the line of a request that failed, also with `aot: false` and inside `group()` or `guard()`. That line is written a moment after the response, so the flush missed it, and a process that froze or exited next lost it.
