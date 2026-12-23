---
'logixlysia': patch
---

A log file that opens but cannot be inspected is closed again. Each attempt left a file descriptor open, so a failing disk could use up the process limit.
