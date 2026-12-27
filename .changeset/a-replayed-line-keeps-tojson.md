---
'logixlysia': patch
---

A line replayed by tail sampling now shows what the `toJSON` of an array returns, and that of an object whose `toJSON` is not enumerable, as a line written at once does. Both were replayed with their raw contents, even when that `toJSON` was there to hide them.
