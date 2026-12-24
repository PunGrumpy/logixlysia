---
'logixlysia': patch
---

A request that a `derive`, a `resolve` or an earlier `onError` answers in a module that mounts its own plugin now has one line and not two. The plugin of that module writes it, with the status the client got. With `aot: false`, an error that an `onError` answered with a `Response` is now logged with the status of that `Response` and not with `200`.
