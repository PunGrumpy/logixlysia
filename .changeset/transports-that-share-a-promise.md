---
'logixlysia': patch
---

A flush calls `flush()` once again on a transport whose `log()` returned the same promise as another transport's. The promise stayed listed for the first of them after it had settled, so every later flush called that transport's `flush()` twice, and the list held the promise for as long as the transport lived.
