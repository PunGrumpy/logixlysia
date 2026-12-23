---
'logixlysia': patch
---

`logRotation.maxFiles` recognizes the file it just rotated when the log is in the root directory, as in `/app.log`, so a clock set back cannot make it delete the newest file there.
