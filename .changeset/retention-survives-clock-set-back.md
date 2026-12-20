---
'logixlysia': patch
---

`logRotation.maxFiles` with a count no longer deletes the file it just rotated when the system clock was set back. Archives written before the change carry a later modification time, so the newest file ranked as the oldest and its lines were lost. The file just rotated is now always kept. Until the clock catches up, files rotated before it can still be deleted ahead of older ones.
