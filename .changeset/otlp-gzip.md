---
'logixlysia': minor
---

The OTLP adapter can gzip its requests. Pass `compression: 'gzip'`, or set `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION` or `OTEL_EXPORTER_OTLP_COMPRESSION` to `gzip`, and each request body is compressed and sent with `Content-Encoding: gzip`. It works in a CommonJS bundle too. Any other `compression` option throws when the transport is created; any other value in a variable is ignored with a warning, as OpenTelemetry's configuration rules ask.
