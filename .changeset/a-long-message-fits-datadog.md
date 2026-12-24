---
'logixlysia': patch
---

A Datadog log with a very long message and several other large fields, such as `hostname`, `service` and a tag, is now cut until it fits the 1 MB limit. It could stay up to a few kilobytes over.
