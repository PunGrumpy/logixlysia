---
'logixlysia': patch
---

`otelEnricher()` and `injectTraceContext()` add nothing when the active span has no valid ids, as when tracing is suppressed for a request or no tracer provider is registered. They wrote a `trace_id` and a `span_id` of all zeros, also over the real `trace_id` that `traceparentEnricher()` read from the caller.
