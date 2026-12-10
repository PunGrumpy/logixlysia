---
'logixlysia': patch
---

`new HttpError(status, ...)` now stores 500 when `status` is not an integer from 200 to 599, so the error's `status`, its `toJSON()`, the response, the log line and your `onError` all see 500. Before, a bare error such as `new HttpError(700, 'boom')` could not become a response: `app.handle` rejected with a `RangeError`, and a running server answered with Bun's HTML error page outside production. A non-integer such as `404.2` now becomes 500 where Bun used to truncate it, and a bare 101 no longer answers Switching Protocols. An error with `code`, `why`, `fix` or `link` already answered 500 for these statuses; its `status` and JSON body's `status` now say 500 too.
