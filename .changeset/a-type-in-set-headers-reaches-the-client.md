---
'logixlysia': patch
---

A handler that returns a `Response` over a file, a `Blob` or a form and writes the content type to `set.headers` now has that type sent. With `aot: false`, inside `group()` or `guard()`, and in sibling modules, the client got the type Bun picks for the body instead.
