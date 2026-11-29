---
'logixlysia': patch
---

`withRedaction` now flushes the transport it wraps as soon as its own queue has drained, instead of first waiting for that transport's deliveries. Before, `flush()` waited for a batching transport's timer, and never returned for a transport that sends only when flushed. A `close()` that passes its deadline now reports the records it gave up on once, and no longer runs the model for them.
