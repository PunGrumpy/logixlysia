---
'logixlysia': patch
---

`error.at`, the `at` line under a `Caused by:` and the frames of a Sentry issue no longer come from a line of the error's own message or name. A client that sent `at /etc/passwd:1:1` on a line of its own chose the place the log showed, and 50 such lines left no real frame in the issue. An error whose message the app replaced after its stack was read can still show such a line, because the stack keeps the old message.
