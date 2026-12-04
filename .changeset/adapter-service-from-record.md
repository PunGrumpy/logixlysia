---
'logixlysia': minor
---

The Datadog and Loki adapters now use the plugin's `service` option as the service name when their own `service` / `serviceName` option and environment variables are not set. Before, they fell back to `logixlysia` and the name had to be repeated per adapter. If you rely on the `logixlysia` default while setting `service` on the plugin, set the adapter's option to keep it.
