---
'logixlysia': patch
---

With `issues: true`, the Sentry adapter now skips stack lines longer than 1024 characters and keeps the 50 innermost frames, the limits Sentry's own SDK uses. A server error whose message held a long line, such as a request body, used to block the event loop while its event was built: about 0.4 s for a 64 KB line. The full stack is still sent as `error.stack`.
