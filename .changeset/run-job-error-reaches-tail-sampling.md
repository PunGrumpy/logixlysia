---
'logixlysia': patch
---

A job run with `runJob` that throws now hands the thrown value to `sampling.tail.keep` as `error`, as a failed request does. Before, `keep` saw no error for a failed job, so a predicate that rescues by error type dropped the job's lines.
