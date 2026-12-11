---
'logixlysia': minor
---

A script, cron job or worker that ends on its own no longer loses the entries its adapters still buffer. Before the process exits, each adapter sends what it holds, buffered or waiting to retry, waiting at most five seconds for a backend that does not answer and reporting what it gave up through `onDropped` as `send-failed`. The adapter stays open, so a `beforeExit` listener of yours can still log through it. The process waits five seconds at most in all, over at most three rounds of sending, and a line logged after that is reported as `send-failed`. A process that ends through `process.exit()` or a signal still needs `flushLogixlysia`. No signal handler is installed.
