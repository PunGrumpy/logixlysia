---
'logixlysia': patch
---

The OTLP adapter now treats header names as case-insensitive when it merges the `headers` option over `OTEL_EXPORTER_OTLP_HEADERS` and over its default `Content-Type`. Before, `Authorization` in the environment and `authorization` in code were both sent, joined into one header value.
