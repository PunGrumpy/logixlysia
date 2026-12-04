---
'logixlysia': patch
---

The `serviceName` option of the OTLP and HyperDX adapters now names the service even when `resourceAttributes` also has a `service.name` key. That key is used only when `serviceName` is unset, and it still wins over the environment variables.
