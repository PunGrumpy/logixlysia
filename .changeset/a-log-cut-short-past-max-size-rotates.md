---
'logixlysia': patch
---

A log file that a full disk or a file size limit cuts short after it passed `logRotation.maxSize` is now rotated. It never was, so every later line was lost, also after a restart or after one rotation that failed, and `maxFiles` never freed the old files that filled the disk.
