---
'logixlysia': patch
---

`flushLogixlysia()` no longer waits for pending writes on transports outside `options`. A stalled transport in one app can no longer cause another app's flush to time out unless they share that transport. The flush still drains all file sinks.
