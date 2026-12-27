---
'logixlysia': patch
---

A handler that removes the request id header from `set.headers`, or gives it another value, now has the last word wherever the plugin is mounted. With `aot: false`, inside `group()` or `guard()`, and in sibling modules, the plugin put its own id back.
