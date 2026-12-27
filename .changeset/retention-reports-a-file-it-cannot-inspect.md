---
'logixlysia': patch
---

`logRotation.maxFiles` now reports a rotated file it cannot inspect. It skipped the file without a word, so on a failing disk old files piled up and `onError` was never called.
