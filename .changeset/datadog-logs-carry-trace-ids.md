---
'logixlysia': minor
---

The Datadog adapter now sends a record's `context.trace_id` and `context.span_id` as top-level `trace_id` and `span_id`, the OpenTelemetry names Datadog uses to link a log to its trace. Before, the ids stayed nested under `context`, where Datadog does not look. Ids that are not valid W3C trace or span ids are left out. A `trace_id` taken from the context replaces a top-level `trace_id` meta field, and a top-level `span_id` meta field is replaced by the context's span id or dropped when the context has none, so the two ids never come from different places. With the `traceparent` enricher alone the record has no span of its own, so only `trace_id` is sent.
