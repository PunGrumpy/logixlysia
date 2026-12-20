---
'logixlysia': patch
---

A line that tail sampling replays now shows a `Date`, `Map` or `Set` as it was when the line was logged, and a value that cannot be read becomes `[Unserializable]` in its own place. Before, changing one of them afterwards changed the line, and an unreadable value dropped it.
