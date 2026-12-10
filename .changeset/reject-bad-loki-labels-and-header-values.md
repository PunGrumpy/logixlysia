---
'logixlysia': patch
---

A Loki label name that Loki rejects, such as `app-name` or `k8s.namespace`, now throws when `createLokiTransport` is called. Before, the transport was created and every push failed with a 400 that Loki does not let a client retry. Every HTTP adapter, and `createHttpTransport`, now also throws at creation when a header name is invalid or a header value holds a line break, a NUL or a character above U+00FF, such as an API key with a newline in the middle from a bad paste. Before, every batch failed with `request failed (TypeError)`, which looked like a network error. The message names the header and never includes its value. Leading and trailing whitespace, a trailing newline included, is still trimmed by `fetch` and still accepted.
