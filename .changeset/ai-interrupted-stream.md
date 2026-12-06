---
'logixlysia': patch
---

`aiMiddleware` now counts a call whose finish reason is `interrupted`, which the AI SDK reports when a provider stream ends without a completion signal, in `ai.errors`. Such a cut-off call used to be recorded as a success.
