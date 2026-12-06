---
'logixlysia': minor
---

`traceparentEnricher()` now writes the span id from the `traceparent` header as `parent_span_id` instead of `span_id`, because that span belongs to the caller, not to the request. OTLP and HyperDX records from it carry `traceId` and no `spanId`, and a query or dashboard that read `context.span_id` from this enricher must read `context.parent_span_id`. `logixlysia/otel` is unchanged and still writes the active span's `span_id`.
