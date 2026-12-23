---
'logixlysia': patch
---

A transport sends each entry within `flushIntervalMs` again when no `Retry-After` holds it back. After such a wait an entry could wait up to twice as long, a batch that filled during the wait sat out one more interval, and a batch split after a 413 did not end the wait although its second half was delivered.
