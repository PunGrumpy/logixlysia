---
'logixlysia': patch
---

A send that failed at the network level passed the runtime's raw `fetch` error to `onError` and stderr, and under Bun that error carries the full endpoint URL, so an API key in its query string was printed. Such a failure is now reported as `[logixlysia] <adapter> transport: request failed (<code>)`, for example `ECONNREFUSED`, and the error carries no URL.
