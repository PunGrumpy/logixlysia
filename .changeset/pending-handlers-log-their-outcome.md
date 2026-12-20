---
'logixlysia': patch
---

A handler that returns a promise Elysia does not await, such as `return query.x ? 'no' : work()`, is now logged when that promise settles, with its duration and the status the client got. With the plugin inside `group()` or `guard()`, or on a later plugin instance's routes, the line was written at once as `200`, so a rejection the client saw as a 500 was logged as a success and its error was lost.
