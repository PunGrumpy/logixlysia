---
'logixlysia': patch
---

A transport whose `minLevel` starts to throw after the plugin was created is reported through `onError`, and the transports after it still get the record.
