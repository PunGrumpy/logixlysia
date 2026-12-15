---
'logixlysia': patch
---

With `maxConcurrentRequests` above 1, a request that was already on the wire when a backend answered `429` with `Retry-After` no longer ends the wait when it succeeds. Only a request that started after the `Retry-After` arrived, such as a retry, a `flush()` or a `close()`, ends it early, so the adapters stay away for as long as the backend asked.
