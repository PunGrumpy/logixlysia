---
'logixlysia': patch
---

An app can have a field named `error` in its context, from `decorate()` or a `derive`. On Elysia 1.x with `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, a request that a `derive` or `resolve` answered was then logged with that field as its message and error, as if it had failed. The line now shows what happened.
