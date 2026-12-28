---
'logixlysia': patch
---

An enricher, a `requestId.generator` and a `sampling.tail.keep` can now be methods of a class that read `this`, as the methods of a transport could. Before this such an enricher failed on every request, and a generator that counted gave each request the same id.
