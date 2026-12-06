---
'logixlysia': patch
---

An adapter that got `413 Payload Too Large` dropped the whole batch and reported every record as `send-failed`. It now sends the two halves of the batch separately, splitting again as needed, so only a record too large by itself is dropped: reported to `onDropped` as `rejected`, or as `send-failed` when it was the only record in the batch.
