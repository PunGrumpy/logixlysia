---
'logixlysia': patch
---

On Elysia 1.x, a handler that returns an error, as in `return new Error('db is down')`, is logged with the status the client gets. With `aot: false`, inside `group()` or `guard()`, and in a second module that mounts its own plugin, the line was `INFO` with status `200` next to a `500`. With the plugin mounted on the app it had the `500` and no message. The line of a 4xx or 5xx now has the message and the error too, except behind a setup plugin, where it has the status alone. When a later `afterHandle` or `mapResponse` hook, or the error's own `toResponse()`, makes a 2xx or 3xx of it, the line is still an `INFO` line. In the layouts named first, a hook or a `toResponse()` that waits for a timer or for I/O is not waited for, and the line is as before. So is the line of a frozen error that has a `toResponse()`, inside `group()` or `guard()`.
