---
'logixlysia': patch
---

Entries an HTTP adapter drops because its queue is full, while no request is in flight, now reach its `onError` when they are dropped, at most once every five seconds. During a `Retry-After` wait the report used to come only after the wait ended, up to an hour later.
