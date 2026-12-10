---
'logixlysia': patch
---

Each request's access line now reads the request context once. Before, it copied the context twice and rebuilt every nested object in it, eight levels deep, so an app that merges a large object such as a cart paid tens of microseconds per request. The line's content is unchanged.
