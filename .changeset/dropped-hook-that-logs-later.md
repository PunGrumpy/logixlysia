---
'logixlysia': patch
---

An `onDropped` hook that logs after an `await` or from a timer is no longer called for the lines it logged itself. With a full queue it called itself without end, and one that logged after an `await` could keep the server from answering at all. The same loop is gone for a hook that logs when a request fails or the vendor rejects its entries, for the `onDropped` and `onError` of `withRedaction`, and for an adapter wrapped in `withRedaction`. The `onError` of an adapter is still called again after each failed send when it logs to that adapter.
