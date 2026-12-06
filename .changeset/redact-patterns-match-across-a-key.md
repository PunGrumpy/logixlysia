---
'logixlysia': patch
---

`autoRedact` matches `redactPatterns` on the text as it was logged, alongside its API key and private key rules, and masks everything any of them matches, so a pattern that covers a key and the text beside it, such as an AWS access key id and its secret, masks all of it. A private key block ends only on an end line that ends in `PRIVATE KEY-----`, so an end line with another label no longer cuts the block short.
