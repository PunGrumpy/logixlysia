---
'logixlysia': patch
---

`withRedaction` now runs at most 8 model calls at once for one record. Before, a record with thousands of strings, such as a logged request body with a long array, started one concurrent call per string.
