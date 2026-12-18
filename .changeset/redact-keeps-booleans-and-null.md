---
'logixlysia': patch
---

`autoRedact` now keeps a boolean, `null` or `undefined` under a built-in sensitive key name instead of turning it into `"[REDACTED]"`, so flags such as `hasPassword: true` or `mfaToken: null` stay readable and keep their type in the log backend. Strings, numbers, objects and arrays under those names are still masked, and a name you list in `redactKeys` is masked whatever its value.
