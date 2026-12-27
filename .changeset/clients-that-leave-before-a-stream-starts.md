---
'logixlysia': patch
---

A request for a stream is now logged when its client leaves before the handler returns. For a generator, or a `Response` over an event stream, such a request had no line at all on Bun before 1.4. Its line is now written when the response is created.
