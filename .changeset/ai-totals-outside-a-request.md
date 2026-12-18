---
'logixlysia': patch
---

AI calls made outside a request no longer pile up in memory. With `aiMiddleware(useLogger)` or `aiTelemetry(useLogger)` in a cron job, a queue worker or startup code, or with a resolver that throws or returns nothing, every call's tool names and tool runs were kept for the life of the process and copied on each new call, so such calls grew slower and the process grew larger. Nothing is kept for them now. Calls inside a request or a `runJob` job add up on its line as before.
