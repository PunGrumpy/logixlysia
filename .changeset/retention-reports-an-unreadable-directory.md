---
'logixlysia': patch
---

`logRotation.maxFiles` now reports a log directory it cannot list. The error was read as an empty directory, so old files piled up and `onError` was never called.
