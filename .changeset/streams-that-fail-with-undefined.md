---
'logixlysia': patch
---

A stream that fails with `undefined`, as `controller.error()` does, is logged as an error. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line is still written when the handler returns, as a success.
