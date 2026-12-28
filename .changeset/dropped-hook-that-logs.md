---
'logixlysia': patch
---

An `onDropped` hook that logs is called once for each line that was lost. The line it logged was lost too while the queue was full, which called the hook again: 700 requests to a vendor that was down ran it about 95,000 times, and the queue then held only the hook's own lines and none of the requests. The same loop is gone for the hooks of `withRedaction`, where a model that failed to load and an `onDropped` that logs stopped the app at its first request. A line the hook logs after an `await` still counts like any other, so do not log to the same adapter there.
