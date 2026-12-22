---
'logixlysia': patch
---

A JSON log line escapes U+0085, so a reader that splits on Unicode line boundaries, such as Python's `splitlines()`, no longer cuts a record in two.
