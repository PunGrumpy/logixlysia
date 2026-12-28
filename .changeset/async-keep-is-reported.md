---
'logixlysia': patch
---

An `async` `sampling.tail.keep` is now reported through `onError` with `sink: 'sampling'`, as an `async` enricher is. The logger cannot wait for it, so it keeps nothing. Failed requests were left out of the log and nothing said why. A `keep` that rejects used to report its own reason, and now reports the same `TypeError` as any other `async` one.
