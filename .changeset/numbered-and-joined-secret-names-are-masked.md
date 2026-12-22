---
'logixlysia': patch
---

`autoRedact` now masks two more kinds of key names. A name with a number after it is read without the number, so `password2`, `API_KEY_2` and `ssn_2` are masked like `password`, `API_KEY` and `ssn`. A `_` or `-` around a name is ignored too, so `__session` is masked. A name written as one word is masked when it ends in `password`, `passwd` or `secret`, or is a common token or key name, such as `PGPASSWORD`, `clientsecret`, `accesstoken` or `privatekey`. This covers object keys, headers, query parameters and objects logged through `store.pino`. Names such as `maxTokens`, `cache_key2`, `publickey` and `idempotencykey` stay readable. A name that matches is masked even when it holds no secret, so `token0`, `token1`, `sig1`, `session-1`, `invalidtoken` and `showpassword` now lose their value, unless it is a boolean, `null` or `undefined`. `store.pino` masks a boolean or `null` too.
