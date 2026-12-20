---
'logixlysia': patch
---

Logging an error costs about a third of the CPU it did while a vendor is down. With `autoRedact` on and three batching transports timing out, 200 concurrent failing requests took 138 ms and now take 34 ms at the median. The IPv6 rule no longer scans a stack trace that cannot hold an address, a full queue of errors is no longer read whole for each new one, and an entry the queue drops is no longer copied first.
