---
'logixlysia': patch
---

A vendor that answers `429` or `503` with `Retry-After: 0` is no longer retried without a pause. Some servers send `0` for a wait of under a second. Every batch then spent its retries at once, and a vendor that was over its limit for 400 ms cost all 640 waiting lines. The retry now waits for the usual backoff, as it does without the header.
