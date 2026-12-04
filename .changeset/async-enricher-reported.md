---
'logixlysia': patch
---

An enricher that returns a promise is now reported through `onError` as a failed enricher, and a rejection of that promise is caught. Before, its fields were silently missing from every line and a rejection surfaced as an unhandled rejection. Enrichers remain synchronous.
