---
'logixlysia': patch
---

On Elysia 1.4 some iterators were streamed only because the plugin was there, and now get the answer that Elysia alone gives. When the response has a header or a status other than `200`, Elysia sends an object literal with a `next()` as JSON. A database cursor whose `next()` gives a document, not a `{ done, value }`, is not streamed at all, so read it in an async generator: `async function* () { yield* cursor }`. A body with nothing but a `next()` method, which Elysia streams too, now gets its line when it ends, with the error if it fails. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line is still written when the handler returns, as a success.
