---
'logixlysia': patch
---

`logRotation` with `maxFiles` or `compress` but neither `maxSize` nor `interval` now prints a warning at startup. Such a config never rotates the log file, so it grew until the disk was full and nothing said why.
