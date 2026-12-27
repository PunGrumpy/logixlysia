---
'logixlysia': patch
---

A handler that returns a part of a file, such as `Bun.file(path).slice(0, 1024)`, is logged with the `206` the client gets. Bun sets that status after the response has left Elysia, so the line carried the handler's own, usually `200`. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, it still does.
