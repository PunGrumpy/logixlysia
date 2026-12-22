---
'logixlysia': patch
---

A `console.error` that throws, as some test setups install, no longer turns a request into a 500 or makes `flushLogixlysia` reject when no `onError` is set.
