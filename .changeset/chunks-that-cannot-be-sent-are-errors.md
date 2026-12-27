---
'logixlysia': patch
---

A `text/event-stream` or `application/x-ndjson` response whose stream sends a chunk that is neither text nor bytes, such as an object that did not go through `JSON.stringify()`, now gets an `ERROR` line that says so. Bun ends the answer at such a chunk, and the request was logged as a success or had no line at all. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line is still written when the handler returns, as a success.
