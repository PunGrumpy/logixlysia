---
'logixlysia': patch
---

An adapter entry logged with a `time` that is an Invalid Date, or not a Date at all, is now stamped with the current time instead of failing its whole batch. Before, one such entry made the batch throw while it was encoded, so every other entry in it was dropped with an opaque error such as "Invalid Date" or "Not an integer".
