---
'logixlysia': patch
---

An `AggregateError`, such as the one `Promise.any` throws when every promise rejects, now logs the errors it holds. Its line used to have no reason at all. The console prints each inner error as a `Caused by:` line, and the JSON line and transports get them in `error.errors`, down to the same three levels as `cause`. One line lists at most 10 of them, those inside a nested `AggregateError` included, and an entry such as `... and 40 more` counts the rest. An `AggregateError` without a message is logged as `2 errors: replica a: ECONNREFUSED`, the count and the first reason. Inner errors are redacted like any other error, and an `errors` field on any other error is treated as before. An `AggregateError` inside a context object is written to JSON with its errors too; the text console still prints only its message there. An error whose `errors` getter throws is now logged with its own message, where it was logged as `Validation failed (request)`.
