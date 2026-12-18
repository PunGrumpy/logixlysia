---
'logixlysia': patch
---

`createMemoryTransport` now evicts its oldest record in constant time once `maxRecords` is full. Before, every later write copied the whole kept list, so high-volume tests slowed as `maxRecords` grew; reads and `waitFor` still see records oldest first.
