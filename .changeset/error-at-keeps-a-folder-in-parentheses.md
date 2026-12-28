---
'logixlysia': patch
---

`error.at` now shows the whole path of an error made at the top level of a module in a folder with a parenthesis in its name, such as `(auth)`. `src/(auth)/login.ts:1:20` was printed as `auth)/login.ts:1:20`.
