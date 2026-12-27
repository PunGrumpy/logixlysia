---
'logixlysia': patch
---

Tail sampling holds what a handler logs until its request ends. In an app that mounts several plugins, `useLogger()` and `store.logger` can write through another one than the plugin of the route. Those lines were held and never written when that plugin sat in a `group()` or a `guard()`, or in an app with `aot: false`. They are now kept or dropped with the request. The `keep` function of that plugin also gets the `error` of the request. On Elysia 2 such lines now have the request ID.
