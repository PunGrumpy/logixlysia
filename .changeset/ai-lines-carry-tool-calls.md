---
'logixlysia': minor
---

`aiMiddleware` now records the tools a model asked to call as `context.ai.toolCalls`, one name per tool call, in order across the request's calls, so a route that runs a tool loop shows which tools it used. Only names are recorded, never tool inputs or outputs; `ai.calls` already counts each step of the loop, and `mergeAIMetrics` accepts `toolCalls` too.
