---
'logixlysia': patch
---

With `autoRedact`, errors thrown from two lines of one function cost as much to log as errors from one line. They cost about three times as much, because each stack trace was checked for secrets again every time the other one had been logged in between.
