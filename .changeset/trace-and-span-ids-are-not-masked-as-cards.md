---
'logixlysia': patch
---

`autoRedact`, which the `prod` preset turns on, no longer masks a trace or span id that happens to look like a card number. An id under `trace_id`, `span_id`, `parent_span_id` or `traceparent`, in snake, camel or kebab case, and a `traceparent` request header keep their value when they have an id's shape, so the line keeps its link to its trace in the OTLP, Datadog and Sentry adapters. Your `redactKeys` and `redactPatterns` still apply to these fields.
