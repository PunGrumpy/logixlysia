---
'logixlysia': patch
---

A finished `Request` passed to `app.handle()` again now gets its own access line, timing, generated request id and merged context. Before, the second dispatch reused the closed first dispatch, so it wrote no line and kept the first dispatch's state.
