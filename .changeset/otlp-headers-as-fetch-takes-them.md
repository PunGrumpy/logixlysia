---
'logixlysia': patch
---

The OTLP adapter sends the `headers` a JavaScript caller gives as a `Headers` object, a `Map` or a list of pairs. It left them out without an error, so a vendor refused every batch as unauthorized.
