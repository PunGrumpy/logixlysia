---
'logixlysia': patch
---

On Bun 1.3, a text line no longer prints a raw byte order mark that follows half a surrogate pair, as a client can send with `"\ud83e\ufeff"` in JSON. A text in Thai, Chinese or Japanese that has a line break is cleaned about five times as fast.
