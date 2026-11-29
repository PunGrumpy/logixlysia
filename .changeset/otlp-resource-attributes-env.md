---
'logixlysia': minor
---

The OTLP adapter reads `OTEL_RESOURCE_ATTRIBUTES` and puts its attributes on the resource of every batch, so logs carry the same deployment attributes as the service's traces. The `resourceAttributes` option wins for a key set in both, and a `service.name` in the variable is used only when `OTEL_SERVICE_NAME` and `serviceName` are unset.
