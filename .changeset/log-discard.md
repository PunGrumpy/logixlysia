---
'logixlysia': minor
---

`log.discard()`, also on `useLogger()`, drops the final line of the current request when its status is below 400, or the success line of a `runJob` run. Error lines and lines the handler already wrote are still logged. `RequestScopedLogger` gains the `discard` member, so a logger you build by hand for a test needs one too.
