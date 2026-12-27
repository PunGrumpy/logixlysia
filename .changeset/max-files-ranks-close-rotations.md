---
'logixlysia': patch
---

A `logRotation.maxFiles` count now keeps the newest files when some of them are compressed and their last lines fell within a millisecond of each other. Compression shifts the time of a file by up to a millisecond, so an older log could be kept and a newer one deleted.
