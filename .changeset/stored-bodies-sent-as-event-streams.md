---
'logixlysia': patch
---

A file, a `Blob` or a string sent as `text/event-stream` or `application/x-ndjson`, or with the AI SDK's `x-vercel-ai-ui-message-stream` header, reaches the client as it does without the plugin. A range request gets only its range, and the answer keeps its length. Such a response is not a stream, so its line is now written when the response is created, also when the file is missing. With `requestId` on, this holds only for a plugin mounted on the app: with `aot: false`, or inside `group()` or `guard()`, such a file is still sent in chunks and as a whole.
