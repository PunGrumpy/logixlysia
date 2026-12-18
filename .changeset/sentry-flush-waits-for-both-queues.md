---
'logixlysia': patch
---

With `issues: true`, the Sentry transport's `flush()`, `close()` and the promise `log()` returns now wait for both the logs and the issue events to finish sending. Before, a failed event send (a 400, for example) settled `flush()` while the logs batch was still on the wire, so a serverless function that froze or a process that exited right after could lose those logs. The failure still reaches the caller as before.
