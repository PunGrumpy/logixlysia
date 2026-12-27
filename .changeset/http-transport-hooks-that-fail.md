---
'logixlysia': patch
---

`createHttpTransport` copes with more of what a JavaScript caller does. A `rejected` that returns a rejected promise no longer ends the process, a `body` that throws `undefined` fails the flush, a `body` that empties its list no longer sends an empty request again and again after a 413, and a `url` with credentials works without `headers`.
