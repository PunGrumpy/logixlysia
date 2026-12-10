---
'logixlysia': patch
---

Text log lines are built faster. Each message, path and context field was escaped one character at a time even when it held nothing to escape, and a long message was read to its end before being cut to the length limit. Clean text now passes after one check, and escaping stops at the limit, so a 1 MB message no longer costs tens of milliseconds per line. The output is unchanged.
