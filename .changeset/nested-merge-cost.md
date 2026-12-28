---
'logixlysia': patch
---

A loop that merges into the same nested object, such as `log.mergeContext({ items: { [id]: result } })` for each item of a batch, no longer blocks the server. Each merge copied the whole object, so 4,000 of them took more than two seconds. They now take about as long as merges at the top level.
