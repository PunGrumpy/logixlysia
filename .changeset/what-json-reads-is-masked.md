---
'logixlysia': patch
---

`autoRedact` now masks more of what JSON writes of a logged value. A secret stayed in clear when an object's own `toJSON` returned that object, when an error class read its `cause` or `errors` through a getter, when a function had a `toJSON`, and when a typed array had a `toJSON` or, with up to 1,024 items, a field of its own. An error whose getter needs a private field was logged as `[Unserializable]` and now keeps its message. `$password` and `@password` in the parameter object of an SQL query are masked like `password`.
