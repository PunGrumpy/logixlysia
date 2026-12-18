---
'logixlysia': patch
---

With tail sampling, a line logged after its request already holds `maxBufferedPerRequest` lines is now dropped without first copying it and the request's context. Before, every such line was copied and then thrown away, so a handler that logged thousands of head-dropped lines with a large context spent seconds on copies, even with `maxBufferedPerRequest: 0`. A rescued request still writes the same first `maxBufferedPerRequest` lines.
