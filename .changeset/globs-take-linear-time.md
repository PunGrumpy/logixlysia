---
'logixlysia': patch
---

A path glob with stars in several segments, such as `/files/*-*/*-*.png`, can no longer be made slow by a request path. One GET with a 2,000 character path could block the process for seconds. Matching now costs at most the length of the path times the length of the glob, for `logFilter`, `logFilter.accessLine` and `sampling.tail.paths`. Every glob matches the same request paths as before.
