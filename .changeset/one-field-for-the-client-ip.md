---
'logixlysia': patch
---

`{ip}` in `customLogFormat` now ends at the first white space or comma of `X-Forwarded-For` or `X-Real-Ip`. A client that sent `X-Forwarded-For: 203.0.113.7 GET /health 200` put all of it into the line, so a parser that splits the line on spaces read a method, a path and a status that never happened. The value is not checked to be an address, so in a format with another separator, such as `|`, a client can still add fields.
