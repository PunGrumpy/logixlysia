---
'logixlysia': patch
---

`autoRedact` now masks more well-known names for a secret: `passphrase`, `pwd`, `credentials`, `cvc`, `cvv2`, `encryption_key`, `master_key`, and the `X-Auth-Key`, `x-functions-key` and `Ocp-Apim-Subscription-Key` headers. Names such as `cache_key`, `primary_key`, `auth` and `otp` keep their values.
