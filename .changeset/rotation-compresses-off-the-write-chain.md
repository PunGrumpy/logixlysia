---
'logixlysia': patch
---

With `logRotation: { compress: true }`, lines written right after a rotation no longer wait for the rotated file to be compressed. The rename happens before the next line as before, and compression and `maxFiles` cleanup now run in the background, one rotation at a time per log file. Flushing and closing the logger wait for that work. A write promise now resolves once its line is on disk, which can be before the previous file's `.gz` exists.
