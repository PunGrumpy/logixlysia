---
'logixlysia': patch
---

A context with very many fields no longer loses its console line. From about 650,000 fields on Bun and 130,000 on Node the line was replaced by a `RangeError`, and an object of that size inside the context was printed as `[Unserializable]`.
