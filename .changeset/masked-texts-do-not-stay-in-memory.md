---
'logixlysia': patch
---

With `autoRedact`, a process no longer holds on to large texts it has logged. The name of a `name=value` pair in the text of an error was kept in a cache as a slice, which kept the whole text in memory, for up to 1,024 names. An error that quoted a 1 MB request body could hold that megabyte until the cache was emptied.
