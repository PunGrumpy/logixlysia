---
'logixlysia': patch
---

`log.mergeContext()` with `null`, `undefined` or another value that is not an object no longer throws and fails the request. It does nothing, as an empty object does.
