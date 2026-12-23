---
'logixlysia': patch
---

A thrown `status()` of 400 or more that reaches the client as a 2xx or 3xx, from an `onError` redirect or in a stream that already started, is logged at its own level with its message. It was an `INFO` line without one.
