---
'logixlysia': patch
---

A `createHttpTransport` whose `body` returns anything other than a string, bytes, a `Blob`, a `URLSearchParams`, a `FormData` or a `ReadableStream` now fails the batch and says so, for example `body must return a string, got array`. An `async` body, one without a `return`, and one that forgets `JSON.stringify()` went out as an empty body or as text such as `[object Object]`. With a vendor that answers 200 to that, every line was lost without a word.
