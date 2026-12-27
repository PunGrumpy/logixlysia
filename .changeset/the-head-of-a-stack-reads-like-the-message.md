---
'logixlysia': patch
---

With `autoRedact`, the first lines of an error's stack are masked exactly as its message is. A value that was masked in the message could stay in clear there, as in `user[password]=null&page=2`. A provider key right after a line of dashes, and the password of a URL that a key runs into, are now masked too. A pattern in `redactPatterns` no longer masks a marker again, which wrote `[[REDACTED]]`. Masking an error costs about half the CPU.
