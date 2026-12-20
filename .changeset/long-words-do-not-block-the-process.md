---
'logixlysia': patch
---

A long word outside Latin-1 no longer blocks the process on Bun. With `autoRedact` on, a logged string such as `https://` and 16,000 Thai letters took half a second, and time grew with the square of the length, so a request body that reached a log could stall the server. The same happened without `autoRedact` for an error message holding a line that starts with `at `. What is masked has not changed.
