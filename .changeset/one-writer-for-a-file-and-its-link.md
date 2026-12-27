---
'logixlysia': patch
---

Two `logFilePath` values for one file, one of them a symlink to that file or a path through a symlinked directory, now share one writer. Each had its own, so when one rotated and compressed the file, the other kept writing to a file that was then deleted, and its lines were lost without a report. A rotation now renames the file that a link leads to and keeps the archives beside it. It used to rename the link, so the next lines went to a new file where the link had been.
