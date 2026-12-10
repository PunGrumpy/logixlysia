---
'logixlysia': patch
---

`withRedaction` now redacts strings inside a `Map`, a `Set`, a class instance and the result of a `toJSON` method. Before, those were handed to the wrapped transport untouched, and the built-in adapters serialized their contents, so PII inside them was sent unredacted even though the same text in a plain field was masked. Such values now reach the wrapped transport as the plain object or array they serialize to, and a `String`, `Number` or `Boolean` object as its primitive. A value that cannot be read, such as a throwing getter, becomes `'[Unserializable]'` and the rest of the record is still redacted. Object and `Map` keys are not redacted, and a `Date` and binary data (`Buffer`, typed arrays) are passed through unredacted as before.
