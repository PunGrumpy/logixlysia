---
'logixlysia': patch
---

An iterator that a handler returns, such as a pub/sub subscription or a cursor, is told to stop as soon as its client leaves, if it has given a value. The plugin held that call back until the iterator gave another one, so a quiet subscription kept its listeners for good. On Bun 1.3, an iterator whose client leaves before the first value is still never told, with or without the plugin. `useLogger()` now also works in the cleanup of a generator whose client left.
