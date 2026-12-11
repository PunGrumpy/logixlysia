---
'logixlysia': minor
---

Every HTTP adapter accepts `maxConcurrentRequests`, from 1 to 16, to keep that many requests in flight at once. A distant backend no longer caps delivery at one batch per round trip, so a burst that used to overflow the queue and drop entries as `queue-full` is delivered. The default stays `1`, which keeps entries in the order they were logged; above `1`, batches can arrive out of order.
