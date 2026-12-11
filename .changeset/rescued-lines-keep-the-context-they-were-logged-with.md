---
'logixlysia': patch
---

A line that tail sampling rescues now shows the context and data it was logged with. Before, it was merged with the request's context only when the request ended, so a rescued line showed later `mergeContext` fields and later edits to objects passed to the log call, and could read as a step the request had not reached yet.
