---
'logixlysia': patch
---

A built-in enricher passed without a call, `enrichers: [geoEnricher]` instead of `geoEnricher()`, is now reported through `onError` with `sink: 'enricher'`. It added no field, and its source code was printed on every text line.
