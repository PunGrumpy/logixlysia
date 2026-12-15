---
'logixlysia': minor
---

A handler that returns a server-sent events, NDJSON or AI SDK UI message stream `Response` is now logged when the stream ends, not when the headers go out. Its `durationMs` covers the whole stream, a stream that fails is logged as an error, context merged while it runs reaches the line, and `toUIMessageStreamResponse()` usage lands on the access line instead of a second `ai call finished` line. Only those responses are held, and never one with `content-encoding`; file, JSON, HTML and plain-text responses are logged as before. Dashboards that read `durationMs` as latency on such routes now see the stream's lifetime.
