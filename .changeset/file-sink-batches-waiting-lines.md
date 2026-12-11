---
'logixlysia': patch
---

The log file sink now writes every line that arrived while the previous write was in progress together, splitting the writes only where `logRotation.maxSize` rotates the file and at 1 MiB per write. Before, only lines logged in the same tick were batched, so on a server each request's line became its own write, and on a slow disk the queue of pending writes grew for as long as requests came in. Line order and when each line's write resolves are unchanged.
