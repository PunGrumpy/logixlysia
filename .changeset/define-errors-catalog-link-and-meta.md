---
'logixlysia': minor
---

`defineErrors` takes a `link` option that gives every entry without its own `link` a docs URL: a string is used as it is, and a function `({ code, key }) => string` builds one per entry. An entry can also declare `meta`, a record your code reads from the factory or the error (`error.meta`), typed from the definition and never logged or sent to the client.
