---
'logixlysia': patch
---

While a vendor is down, a request that fails now costs one batch (`maxBatchSize` records, at least 20) and no longer all that waited, up to 500. With ten records a second and a vendor that hangs for a minute, 60 to 80 of 600 records are lost where it used to be 335 to 493. A vendor that refuses the connection, or answers with an error at once, still costs about as many records as before, because each batch fails right after its retries. An outage also takes less CPU and memory.
