---
'logixlysia': patch
---

A request whose JSON body fails to parse no longer copies part of that body into the log. The parser's message quotes the text it choked on, and it reached the error line as the error's `cause`. The cause of a 4xx error is now logged by name only, unless `logErrorPayload` is on.
