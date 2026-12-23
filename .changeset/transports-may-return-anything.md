---
'logixlysia': patch
---

A custom transport whose `log()` returns something other than a promise, such as `log: (level, message) => lines.push(message)` in JavaScript, no longer causes an unhandled `TypeError` for each line, which ended the process on Node.
