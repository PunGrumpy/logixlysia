---
'logixlysia': patch
---

A disk that fills up while a rotated log is compressed no longer costs the whole file. On Bun 1.3 the archive could end early without an error, and the rotated file was then deleted, so every line in it was gone and `onError` heard nothing. The cut archive is now removed, the rotated file stays, and `onError` gets the failure.
