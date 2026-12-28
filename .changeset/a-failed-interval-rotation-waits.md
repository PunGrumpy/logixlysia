---
'logixlysia': patch
---

An interval rotation that fails, as in a directory the app may not write to, is now tried again one `interval` later and calls `onError` once for each try. It was tried and reported again with every write to the file, so a busy app called `onError` for nearly every request until the permission was fixed.
