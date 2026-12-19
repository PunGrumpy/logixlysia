---
'logixlysia': patch
---

`createMemoryTransport` and `withRedaction` now keep the original log time even if the caller changes the supplied `Date` after `log()` returns. An invalid `Date` falls back to the time the transport received the record.
