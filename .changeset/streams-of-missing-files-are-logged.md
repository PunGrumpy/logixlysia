---
'logixlysia': patch
---

A `Response` over `Bun.file(path).stream()`, sent as `text/event-stream` or `application/x-ndjson`, is now logged when the file is missing, cannot be read or is a directory. The client got a `500`, but the request had no line. It now has an `ERROR` line with that status and the reason. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line still carries the handler's own status.
