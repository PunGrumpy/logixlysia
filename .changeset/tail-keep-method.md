---
'logixlysia': minor
---

A `sampling.tail.keep` predicate now receives the request's `method` (`JOB` for a job run with `runJob`), so it can rescue every write on a path whose reads are sampled. `RequestOutcome.method` is optional in the type, so an outcome built by hand stays valid. The docs now say that the `context` handed to `keep` is copied one level deep.
