---
'logixlysia': patch
---

An `HttpError` with status 204, 205 or 304 and a `code`, `why`, `fix` or `link` is sent as a 500, because those statuses cannot carry a body. Its JSON body now says `"status": 500` too, instead of the status the error was built with.
