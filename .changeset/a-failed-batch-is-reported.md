---
'logixlysia': patch
---

A full batch that a vendor refused is reported to `config.onError` when the `onDropped` hook of its adapter logs at once. The line of the hook ended the wait for that batch before its failure was kept, so the promise of `log()` resolved as if the entries had been stored. `flush()` could do the same.
