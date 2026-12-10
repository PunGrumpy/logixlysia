---
'logixlysia': minor
---

`aiMiddleware(log, { prices })` now adds `ai.costUsd` to the request's line: each model call is priced from your table (US dollars per million tokens, keyed by model id), with separate rates for prompt-cache reads and writes, and the request's calls are summed. A model missing from the table adds nothing, and `mergeAIMetrics` sums a `costUsd` you computed yourself.
