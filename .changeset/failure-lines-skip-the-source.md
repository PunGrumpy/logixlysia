---
'logixlysia': patch
---

A failed transport, file write or log rotation with no `onError` now prints its message and stack on stderr. Before, Bun printed the line of minified code the error came from first, about 1 KB of it, so the message was hard to find in container logs.
