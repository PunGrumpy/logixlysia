---
'logixlysia': patch
---

A rotation or a compression that cannot look at its log file, as on a failing disk, is now reported to `onError` with `sink: 'rotation'`. Any such error was read as a missing file, so the log grew past `maxSize` or stayed uncompressed without a word.
