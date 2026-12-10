---
'logixlysia': patch
---

`withRedaction` now redacts strings inside a `Map`, a `Set`, a class instance and the result of a `toJSON` method. Before, those were handed to the wrapped transport untouched, and the built-in adapters serialized their contents, so PII inside them was sent unredacted even though the same text in a plain field was masked. Such values now reach the wrapped transport as the plain object or array they serialize to. A `Date` and binary data are passed through as before.
