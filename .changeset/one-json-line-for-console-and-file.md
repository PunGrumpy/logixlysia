---
'logixlysia': patch
---

With `consoleFormat: 'json'` and `fileFormat: 'json'`, the log file now gets the very line the console prints. The line was built once for each, so a value whose `toJSON` returns something else on the second call was logged with two values.
