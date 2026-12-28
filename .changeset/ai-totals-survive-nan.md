---
'logixlysia': patch
---

One model call that reports `NaN` or another value that is no number of tokens no longer turns the token totals of its request into `null`. The count is left out and the tokens counted before it stay. This also holds for the numbers you pass to `mergeAIMetrics`, where a sum with a missing field gives `NaN`.
