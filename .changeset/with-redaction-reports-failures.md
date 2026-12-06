---
'logixlysia': patch
---

`withRedaction` without an `onError` option no longer loses failures silently. A model that fails to load, a model call that rejects, a wrapped transport whose `log()` fails and a record dropped because the queue is full are each written to stderr as one line, and each kind of failure has its own five-second window, so a frequent failure does not hide a different one. A failed load says that the model is not retried and that every record is dropped, or forwarded unredacted with `onFailure: 'forward'`, for the life of that transport. The line for a full queue gives the queue size. The other lines name the error's class, and its code when that is a short identifier such as `ENOENT`, but never its message, stack or other fields, because an error from the model or the wrapped transport can hold the unredacted record. `onError` receives the full error as before.
