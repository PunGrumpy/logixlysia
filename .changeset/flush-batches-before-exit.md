---
'logixlysia': minor
---

A script, cron job or worker that ends on its own no longer loses the entries its adapters still buffer. Before the process exits, each adapter sends them, waiting at most five seconds for a backend that does not answer and reporting what it gave up through `onDropped` as `closed`. A process that ends through `process.exit()` or a signal still needs `flushLogixlysia`. No signal handler is installed.
