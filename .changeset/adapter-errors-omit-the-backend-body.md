---
'logixlysia': patch
---

An adapter's error for a failed request now names the HTTP status only, as `[logixlysia] OTLP transport: HTTP 401`, and no longer copies the first 200 characters of the backend's response body. Some backends quote the request's credentials in that body, so the transport's own token could reach stderr or an error monitor. Set `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS=1` to add the body back while you debug.
