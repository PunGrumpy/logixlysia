---
'logixlysia': patch
---

`logRotation.maxFiles` with a count now keeps the newest archives when two or more were rotated in the same millisecond. Such files share a modification time, and before, the directory listing's order decided which one was deleted, so a burst of logs that crossed `maxSize` twice in quick succession could delete a newer archive and keep an older one. Files with the same modification time are now ranked by the order they were rotated in.
