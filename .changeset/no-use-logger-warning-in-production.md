---
'logixlysia': patch
---

`useLogger()` without `useAsyncLocalStorage` no longer prints its warning to stderr in production. The published build printed it whatever `NODE_ENV` was.
