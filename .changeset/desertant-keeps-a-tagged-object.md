---
'logixlysia': patch
---

`withRedaction` no longer replaces an object with `[Unserializable]` when its `Symbol.toStringTag` is `String`, `Number`, `Boolean` or `BigInt`. It is redacted field by field, like any other object.
