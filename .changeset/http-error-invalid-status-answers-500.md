---
'logixlysia': patch
---

An `HttpError` without `code`, `why`, `fix` or `link` whose status is not an integer from 200 to 599, such as `new HttpError(700, 'boom')`, now answers 500 with its message. Before, Elysia could not build the response: `app.handle` rejected with a `RangeError`, and a running server answered with Bun's HTML error page outside production. An `HttpError` with one of those fields already fell back to 500. The error's own `status` is unchanged.
