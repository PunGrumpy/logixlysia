---
'logixlysia': patch
---

With `autoRedact` on, which the `prod` preset sets, a request's URL, method and headers are redacted once per request instead of once per line, so a request that writes several lines spends less time logging. The output is unchanged.
