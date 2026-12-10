---
'logixlysia': minor
---

`defineErrors(definitions, { prefix })` declares each error once: its status, message, `why`, `fix` and `link`. It returns one typed factory per entry that builds an `HttpError` with the code `prefix + key`, and `factory.is(error)` checks a caught error. `listErrors(catalog)` returns the codes and their client-facing fields as plain data, for a docs page. Both are exported from `logixlysia` and from the dependency-free `logixlysia/errors`.
