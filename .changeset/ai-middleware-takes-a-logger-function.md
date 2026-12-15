---
'logixlysia': minor
---

`aiMiddleware` also takes a function that returns the logger, such as `useLogger`. It runs at the start of each model call, so a model wrapped once at module level records every call on the request that made it. A logger passed directly works as before.
