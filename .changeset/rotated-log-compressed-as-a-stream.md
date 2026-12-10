---
'logixlysia': patch
---

A rotated log file is now compressed as a stream. Before, `logRotation: { compress: true }` read the whole rotated file into memory and compressed it in one piece, so a process grew by about the size of its log at every rotation: a 282 MB file took resident memory from 33 MB to 243 MB. The same file now peaks near 55 MB. A compression that fails part-way no longer leaves a truncated archive beside the original.
