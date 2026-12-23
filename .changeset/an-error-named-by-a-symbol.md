---
'logixlysia': patch
---

On Bun 1.3, logging an error whose `name` or `message` is a symbol no longer crashes the app. Bun cannot write the stack of such an error, so its line has none.
