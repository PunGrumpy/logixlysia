---
'logixlysia': patch
---

An error thrown inside `guard()` after the access line was written, for example by an `afterHandle` hook, now has one error line. Elysia runs the error hooks twice for it there, and the plugin wrote both.
