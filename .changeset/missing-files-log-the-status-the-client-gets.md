---
'logixlysia': patch
---

With the plugin mounted on the app, a handler that returns `Bun.file(path)` or Elysia's `file(path)` for a directory, or for a file that is missing or cannot be read, is now logged with the status the client gets and the `ENOENT`, `EACCES` or `EISDIR` error. Bun opens the file after Elysia has produced the response and answers 500 (404 or 403 from Bun 1.5), while the line said `INFO` with the handler's own status, so alerts and tail sampling saw a success. These requests now appear as `ERROR` or `WARNING` lines. Inside `group()` or `guard()`, with `aot: false`, or for a file you wrap in a `Response` yourself, the line still has the handler's own status. The formatting page lists the other cases. With `autoRedact`, the error leaves the file's path out.
