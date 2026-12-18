---
'logixlysia': patch
---

With `autoRedact` on, a sensitive `name=value` pair is now masked outside a query as well: a session id in a path parameter such as `/app/page;jsessionid=…`, a token in a fragment such as `#access_token=…`, and the secrets of a form body logged as a string, such as `grant_type=refresh_token&refresh_token=…&client_secret=…`. Before, only a pair in a string that held a `?` was masked. As with a query, text that is not a URL can change where it holds `name=` for a sensitive name after `?`, `&`, `;` or `#`.
