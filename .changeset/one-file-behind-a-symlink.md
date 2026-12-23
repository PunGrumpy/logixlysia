---
'logixlysia': patch
---

Two `logFilePath` values that name one file, one of them through a symlinked directory, now share one writer. Each had its own, so when one rotated and compressed the file, the other kept writing to a file that was then deleted, and its lines were lost without a report.
