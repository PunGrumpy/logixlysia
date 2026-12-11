---
'logixlysia': patch
---

A `useLogger().fork()` that fails with no request in scope now prints one stderr line naming the label and the error's type, at most once every five seconds, instead of the raw error with its message and stack, which skipped redaction.
