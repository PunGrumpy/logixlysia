---
'logixlysia': patch
---

`createPostHogTransport` now gives each event a `uuid`, made once per record and sent again with it when a batch is retried or split after a `413`. PostHog de-duplicates on it, so a request PostHog stored but answered after the adapter's `timeout` no longer stores its events two or three times.
