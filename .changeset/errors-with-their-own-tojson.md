---
'logixlysia': patch
---

`autoRedact` and `redactKeys` now mask what an error's own `toJSON` method returns. An error whose `toJSON` reads the original error, as an arrow function does, or gives a field a secret name, as in `{ password: this.input }`, was written as the method returned it. A `password=…` in the text of the `message` or `stack` it returns is masked too, as it is on the error itself.
