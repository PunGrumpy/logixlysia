---
'logixlysia': patch
---

A full disk no longer spoils the first line written after it. The disk takes the part of a write that fits, so the log file stopped in the middle of a line, and the next line was joined to it, which made both unreadable as JSON while the logger counted the second one as written. The next write now starts on a new line. The same holds for a file that a crashed process left in the middle of a line, when this process may read it. `onError` is now called only for the lines that did not fit, not for every line of the write that failed.
