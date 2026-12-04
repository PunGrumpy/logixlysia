---
'logixlysia': patch
---

The Sentry adapter's `environment` and `release` options are no longer replaced by a `sentry.environment` or `sentry.release` key in `tags` or in a record's data. The Loki adapter now uses `labels.service_name` when `serviceName` is not set, ahead of `LOKI_SERVICE_NAME`, `OTEL_SERVICE_NAME` and the default; before, it was discarded.
