---
'logixlysia': patch
---

When a process that ends on its own gives up on a backend that did not answer within the five seconds before exit, the adapters no longer start another request to it right after. A send the interval timer or a full batch had been waiting to start used to begin then and hold the process for the adapter's whole request `timeout`. What is left is reported through `onDropped` as `send-failed` when the process exits, or sent as usual if it keeps running.
