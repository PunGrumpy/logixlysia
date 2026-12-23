---
'logixlysia': patch
---

`geoEnricher()` and `traceparentEnricher({ tracestate: true })` no longer leave the first part of a secret in the record when it stands where a long header value is cut. The word at the cut is dropped.
