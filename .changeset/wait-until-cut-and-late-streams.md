---
'logixlysia': patch
---

On Vercel, or with `config.waitUntil`, the lines of a streamed response are now flushed before the function can freeze in two cases that used to miss it. When the client cuts a stream, its line is handed to Vercel's `waitUntil` too: the plugin now looks that function up when the request starts, not from the abort, which runs outside the request's context. A line the request writes after its final one, such as `ai call finished` from a text stream still being sent, now gets its own flush through `waitUntil`, instead of waiting for the next batch interval. Lines written in the same tick share one flush, and a request that writes no late line hands over exactly one flush as before.
