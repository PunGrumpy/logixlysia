---
'logixlysia': patch
---

Lines written right after a rotation no longer wait for the rotated file to be compressed (`compress: true`) or for old files to be removed (`maxFiles`, with or without compression). The rename happens before the next line as before, and compression and cleanup now run in the background, one rotation at a time per log file. A rotation waits only while the previous rotation's compression and cleanup are still running, so rotated files do not pile up when writes outpace it. Flushing and closing the logger wait for that work. A write promise now resolves once its line is written to the file, which can be before the previous file's `.gz` exists. A `.gz` archive now keeps the modification time of the file it was made from, so `maxFiles` ranks and ages archives by their last line rather than by when compression finished. An `onRotationError` that throws no longer stops later archives; the error is printed to the console instead.
