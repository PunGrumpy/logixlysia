---
'logixlysia': patch
---

A log line is no longer joined to a half-written one when the end of the log file cannot be read. It starts on a line of its own. A file that this process may write and not read is still continued as it was left.
