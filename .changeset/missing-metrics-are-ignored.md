---
'logixlysia': patch
---

`mergeAIMetrics(log, undefined)` records nothing, as `log.mergeContext(undefined)` does. It threw, so a handler that passed on the usage of an SDK answer without one gave its client a `500`.
