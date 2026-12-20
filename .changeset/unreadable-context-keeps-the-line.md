---
'logixlysia': patch
---

`log.mergeContext()` and `log.error()` no longer throw into the handler when they are given a value that cannot be read, such as a revoked Proxy or an object whose getter throws. A field that cannot be read is logged as `[Unserializable]` beside the others, and a line whose own context holds one is still written.
