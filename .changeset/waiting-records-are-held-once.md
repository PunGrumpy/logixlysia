---
'logixlysia': patch
---

Records that wait for a slow or failing vendor take less memory, and a log call takes about a third less time to hand one over. A record is copied once for all built-in transports, which share one text of it, and a request body no longer holds a second copy of the records in it.
