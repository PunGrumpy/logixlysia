---
'logixlysia': patch
---

When a backend answers `429` or `503` with a `Retry-After` header, the HTTP adapters now stay away for that long. A `Retry-After` above 30 seconds no longer leads to retries of the same batch before then: the batch fails at once and is reported as `send-failed`. After a batch fails with `Retry-After`, neither the interval timer nor a `log()` that fills a batch starts a send until that time has passed (at most one hour); requests already in flight carry on. New entries wait, and those beyond `maxPendingBatches × maxBatchSize` are dropped and reported as `queue-full`. Only an explicit `flush()` or `close()` sends during the wait, and a delivered batch ends it.
