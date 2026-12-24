---
'logixlysia': patch
---

An error that a handler throws, or that `log.error(err)` gets, takes less memory to log. With `autoRedact`, logging an error with five causes allocates less than half of what it did, so an app that logs many errors at once collects garbage less often.
