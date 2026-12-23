---
'logixlysia': patch
---

`logRotation.maxFiles` no longer deletes a rotated log and keeps the broken archive beside it. A process killed while it compresses leaves both, and the archive is the newer of the two, so counting them as two files deleted the readable one. The two now count as one file and are deleted together when their turn comes.
