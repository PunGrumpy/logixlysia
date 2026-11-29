---
'logixlysia': minor
---

The OTLP adapter reads `OTEL_RESOURCE_ATTRIBUTES` and puts its attributes on the resource of every batch, so logs can carry the deployment attributes the service's traces get from the same variable. The `resourceAttributes` option wins for a key set in both, and a `service.name` in the variable is used only when `OTEL_SERVICE_NAME` and `serviceName` are unset.
