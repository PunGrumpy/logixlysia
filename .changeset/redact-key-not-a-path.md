---
'logixlysia': patch
---

A `redactKeys` entry that starts with `context.`, `request.` or `error.` now prints a warning that it is a key name, not a path, and names the key to use. Before, an entry such as `'context.userId'` was accepted and masked nothing.
