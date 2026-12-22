---
'logixlysia': patch
---

With `autoRedact`, the IPv4 host of a URL quoted in a message or an error is now masked like an address on its own: `fetch http://10.0.0.5:3000/x failed` is logged as `fetch http://[REDACTED]:3000/x failed`. A version after a slash, such as `Chrome/120.0.0.0` or `/v/1.2.3.4`, is still kept.
