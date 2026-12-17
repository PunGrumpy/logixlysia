---
'logixlysia': patch
---

A file transport with `logRotation.maxSize` now counts the bytes already in the log file it continues from its first write after start. Before, a restart under load could carry that file past `maxSize` by up to another `maxSize` before the first rotation; now every archive ends at most one line past the limit.
