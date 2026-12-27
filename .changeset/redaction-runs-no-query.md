---
'logixlysia': patch
---

`withRedaction` no longer runs an object that has a `then`, such as a database query you logged without `await`. It ran the query and delivered its rows without redaction, and when the query never answered, no later record was delivered. A `String` object is now redacted as the text that its own `toString` returns, and a promise for a model that rejects before the first record no longer ends a Node process.
