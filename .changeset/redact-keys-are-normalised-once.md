---
'logixlysia': patch
---

With `autoRedact` on, each `redactKeys` entry is now normalised once instead of on every key the plugin checks. An app with ten `redactKeys` spent tens of microseconds per request rewriting the same names; the same keys are masked as before.
