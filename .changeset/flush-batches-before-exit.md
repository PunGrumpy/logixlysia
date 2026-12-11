---
'logixlysia': minor
---

A script, cron job or worker that ends on its own no longer loses the entries its adapters still buffer. Each time the event loop empties, the adapters send what they hold, buffered or waiting to retry, and the process waits for them at most five seconds over at most three rounds. Those start over when the process keeps running after a round, but rounds run only within ten seconds of the first time the event loop empties, and a backend that does not answer within a round's time ends this send for good. Nothing buffered is dropped while the process keeps running: if a `beforeExit` listener schedules more work, entries go out as usual. What is still held when the process exits, including through `process.exit()`, is reported through `onDropped` as `send-failed` and to the adapter's `onError`, or stderr without one. A process that ends through `process.exit()` or a signal still needs `flushLogixlysia` to send. No signal handler is installed.
