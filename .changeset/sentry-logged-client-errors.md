---
'logixlysia': patch
---

With `issues: true`, `log.error(error)` now sends a 4xx `error.status` to Sentry Logs without opening an Issue. A numeric response `status` still takes precedence.
