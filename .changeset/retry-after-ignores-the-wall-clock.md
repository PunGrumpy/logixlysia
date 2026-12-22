---
'logixlysia': patch
---

A clock set back while a transport waits for a `Retry-After` no longer stretches the wait. The queue could stop sending on its own for as long as the clock had moved.
