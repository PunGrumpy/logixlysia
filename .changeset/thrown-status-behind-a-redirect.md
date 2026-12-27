---
'logixlysia': patch
---

A thrown `status()` of 400 or more that reaches the client as a 2xx or 3xx, from an `onError` redirect or in a stream that already started, is logged at its own level with its message. It was an `INFO` line without one. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, a `status()` thrown in a stream is still logged as a success. Inside `group()` or `guard()`, an `onError` that answers with a redirect `Response` still gives an `ERROR` line with `500`.
