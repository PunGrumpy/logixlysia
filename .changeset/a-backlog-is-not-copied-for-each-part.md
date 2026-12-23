---
'logixlysia': patch
---

A burst of lines with a small `logRotation.maxSize` no longer takes memory that grows with the square of the burst. With 40,000 lines of 100 bytes and `maxSize: '1k'`, a process that starts at 60 MB grew above 1.2 GB. It now stays near 120 MB.
