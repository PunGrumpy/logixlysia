---
'logixlysia': patch
---

A record sent to several built-in transports is copied once for all of them, not once for each. This saves CPU and memory while vendors are down and their queues are full.
