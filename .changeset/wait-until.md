---
'logixlysia': minor
---

Add `config.waitUntil`. On a serverless platform, pass its `waitUntil` function, and after each request's and each `runJob` job's final line the plugin hands it a flush of every transport and the file sink, bounded by `flushTimeoutMs`, so the function stays alive until those lines are delivered. Unset, nothing changes.
