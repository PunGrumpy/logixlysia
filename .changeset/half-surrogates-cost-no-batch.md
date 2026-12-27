---
'logixlysia': patch
---

A request whose JSON holds half of a surrogate pair, such as `"\ud83d"`, can no longer cost the other records of its batch. Some JSON parsers refuse that escape and the whole document with it, so the adapters now send U+FFFD in its place.
