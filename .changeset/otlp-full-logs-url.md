---
'logixlysia': patch
---

The OTLP and HyperDX adapters accept an endpoint that already ends in `/v1/logs`. Before, such a URL was sent to `/v1/logs/v1/logs`, the backend answered 404 and every batch was lost. `OTEL_EXPORTER_OTLP_ENDPOINT` and `HYPERDX_OTLP_ENDPOINT` follow the same rule.
