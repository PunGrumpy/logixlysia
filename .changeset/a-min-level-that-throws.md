---
'logixlysia': patch
---

A transport whose `minLevel` throws when it is read is reported through `onError`, and the transports after it still get the record.
