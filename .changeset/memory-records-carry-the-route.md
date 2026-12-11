---
'logixlysia': minor
---

Records from `createMemoryTransport` now have a `route` field: the route pattern Elysia matched, such as `/users/:id`, or `undefined` when no route matched. A test that checks grouping by endpoint no longer has to read `record.meta.request.route`.
