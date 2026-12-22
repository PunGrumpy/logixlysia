---
'logixlysia': patch
---

`autoRedact` and `redactKeys` now mask what an error's own `toJSON` method returns. An error logged in context, such as an Axios error, was written with the values its `toJSON` read from the original. A `password=…` in the text of the `message` or `stack` it returns is masked too, as it is on the error itself.
