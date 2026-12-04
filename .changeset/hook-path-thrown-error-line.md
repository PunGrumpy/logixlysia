---
'logixlysia': patch
---

A request that throws, throws an `HttpError` or fails validation is now logged when the plugin is mounted inside `group()` or `guard()`. Before, on a compiled app (the default), such a request wrote no line at all, and lines its handler had logged before throwing could be lost with it.
