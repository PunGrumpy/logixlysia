---
'logixlysia': patch
---

With `autoRedact`, the URL of a request sent to an IP address, such as `http://10.0.0.7:3000/health`, is masked in about a quarter of the time. The address is written as one `redacted`, also when a pattern of yours matches only a part of it.
