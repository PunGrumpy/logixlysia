---
'logixlysia': patch
---

`autoRedact` now masks more well-known names for a secret: `passphrase` (also as the last part of a name, such as `ssh_passphrase`), `cvc`, `cvv2`, any name ending in `encryption_key`, `master_key`, `auth_key` or `functions_key` (so `encryption_key`, `X-Auth-Key` and `x-functions-key` match), and the `Ocp-Apim-Subscription-Key` header. Names such as `pwd`, `credentials`, `subscriptionKey`, `cache_key`, `primary_key`, `auth` and `otp` keep their values.
