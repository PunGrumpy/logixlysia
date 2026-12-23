---
'logixlysia': patch
---

A line replayed by tail sampling now shows what the `toJSON` of an array or an object returns, as a line written at once does. An array of a class with a `toJSON`, or an object whose `toJSON` is not enumerable, was replayed with its raw contents, even when that `toJSON` was there to hide them.
