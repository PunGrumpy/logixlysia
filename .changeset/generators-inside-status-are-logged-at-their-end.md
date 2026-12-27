---
'logixlysia': patch
---

A generator that a handler returns inside `status()`, such as `status(201, generate())`, is now logged when its body ends, like a generator returned by itself. Its line was written at the start as a success, so it held no duration of the stream, no error the body failed with, and no context merged while the body ran. The client gets the same answer as before. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line is still written when the handler returns, as a success.
