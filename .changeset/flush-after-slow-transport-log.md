---
'logixlysia': patch
---

`flushLogixlysia()` now sends what a custom transport buffers at the end of a slow async `log()`. Before, the transport's `flush()` ran while that `log()` was still in flight, found nothing to send, and the entry stayed in memory after the flush resolved, so a function that froze or exited next lost it. A transport whose own `log()` was still pending when the flush began now has its `flush()` called once more after those calls settle, within the same `timeoutMs`. Every other transport's `flush()` is still called once.
