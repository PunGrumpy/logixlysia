---
'logixlysia': patch
---

The Datadog transport now keeps a log under 1 MB when a reserved field such as `http` or a field name is what makes it large. It cut the message away and still sent more than Datadog accepts.
