---
'logixlysia': patch
---

The Sentry adapter now sends `span_id` when the record carries a valid `context.span_id` together with a valid `context.trace_id`, so a log links to the span that was active and not only to its trace. A `context.trace_id` of all zeros, which is not a valid trace id, is no longer sent; the log gets a generated one instead. Whole numbers beyond 2^53 are now sent as `double` attributes rather than `integer`, as the OTLP adapter already does.
