---
'logixlysia': patch
---

With `autoRedact`, a relative URL in a `Location`, `Content-Location` or `Referer` header now has the values of its sensitive query parameters masked, as an absolute URL does. Before, `Location: /callback?token=...` was masked only when the value itself matched a pattern.
