---
'logixlysia': patch
---

`createDatadogTransport` now throws when it is created if `site` (or `DD_SITE`) is not a bare Datadog site hostname such as `datadoghq.eu`. A URL like `https://datadoghq.eu`, the `app.datadoghq.eu` web host or a trailing slash used to be accepted and then failed every flush; the error now names the site it most likely meant.
