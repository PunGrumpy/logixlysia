---
'logixlysia': patch
---

An `Error` in a context value with a field whose getter throws keeps the rest of its fields in JSON. Without `autoRedact` the whole error was logged as `[Unserializable]`.
