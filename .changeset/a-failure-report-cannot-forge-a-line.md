---
'logixlysia': patch
---

A failure that the logger reports on stderr, such as an enricher that throws, can no longer clear the terminal or print what looks like a log line of its own. Control characters in it are escaped or removed as they are in text log lines, and every line after the first is indented by four more spaces.
