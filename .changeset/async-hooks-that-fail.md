---
'logixlysia': patch
---

A hook written as an `async` function can no longer end the process when it fails. `onError`, an adapter's `onError` and `onDropped`, `sampling.tail.keep`, `requestId.generator` and `waitUntil` had their throws caught, but a promise they returned was left alone, and on Node a rejection nobody handles stops the app. A rejected `keep` is reported to `onError` with `sink: 'sampling'` and a rejected `waitUntil` with `sink: 'shutdown'`, as when they throw. `keep` and `requestId.generator` must still answer synchronously.
