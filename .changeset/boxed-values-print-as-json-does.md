---
'logixlysia': patch
---

A `String` or `Number` object with its own `toString` or `valueOf`, such as a wrapper that masks a secret, is written the same way whether or not the record also carries an error. Before, next to an `Error` it was written as the value inside it.
