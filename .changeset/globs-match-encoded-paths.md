---
'logixlysia': patch
---

A path glob in `logFilter` and `sampling.tail.paths` now matches a route with a space or a character outside ASCII when it is written as the route is, such as `/café` or `/สินค้า/**`. The path of a request is percent-encoded, so an excluded route was logged and `tail.paths` kept nothing. A glob that starts with neither `/` nor a wildcard, such as `health`, can match no path, and a `console.warn` at startup now says so.
