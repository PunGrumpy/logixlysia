---
'logixlysia': patch
---

The error an adapter reports when a request fails on the network (connection refused, DNS, timeout) no longer carries the request URL. Under Bun the runtime's error held the full URL in a `path` property, so a transport built with `createHttpTransport` whose URL has a key in its query string wrote that key to stderr or to `onError` on every network failure. The reported error now has a message, the error `code`, and nothing else.
