---
'logixlysia': minor
---

Transport records, JSON console lines and JSON file lines now carry `request.route`, the route pattern Elysia matched (for example `/users/:id`), so a log backend can group requests by endpoint instead of by URL. The pattern holds no parameter values and no query string. A request that matched no route, such as a 404, a request an `onRequest` hook answers itself, a `runJob` or `log.fork()` line and a WebSocket socket line have no `route`. On Elysia 2, Elysia reports a route only for a path with a parameter or a wildcard, so a static route and a WebSocket upgrade have no `route` there. `redactPatterns` and the `autoRedact` value patterns run on the pattern as they do on the URL. Text lines are unchanged. If your tests compare a record's whole `request` object, or snapshot `meta` or a JSON line, they now see the extra `route` key. With `semanticConventions: true`, the OTLP and HyperDX transports also send it as `http.route`.
