---
'logixlysia': patch
---

With `issues: true`, the Sentry transport no longer throws after it took the log when the status of a raw error cannot be read. The log is sent, and no issue is opened for it.
