---
'logixlysia': minor
---

On Vercel the plugin now finds the current request's `waitUntil` by itself, so buffered adapter logs are flushed after each request, `runJob` job and `log.fork()`, within `flushTimeoutMs`, without passing `config.waitUntil` or installing `@vercel/functions`. Before, an app that did not pass it lost whatever was still buffered when the function froze. A `waitUntil` you pass still takes precedence, and nothing changes where Vercel's request context is absent, such as a long-running server.
