---
'logixlysia': minor
---

`log.fork(label, fn)` runs background work from a handler as a job whose lines carry `parentRequestId`, or the parent's method and path when request ids are off. Its promise never rejects, and `waitUntil` is called as soon as the fork starts, so serverless platforms keep the function alive until the fork's logs are sent. `RequestScopedLogger` gains the `fork` member, so a logger you build by hand for a test needs one too.
