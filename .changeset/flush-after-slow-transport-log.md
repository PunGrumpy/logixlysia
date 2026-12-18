---
'logixlysia': patch
---

`flushLogixlysia()` now sends what a custom transport buffers at the end of a slow async `log()`. Before, the transport's `flush()` ran while that `log()` was still in flight, found nothing to send, and the entry stayed in memory after the flush resolved, so a function that froze or exited next lost it. When a `log()` was still pending, the flush now calls each transport's `flush()` once more after the pending writes settle, within the same `timeoutMs`. The built-in adapters were not affected.
