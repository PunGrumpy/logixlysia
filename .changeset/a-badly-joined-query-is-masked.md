---
'logixlysia': patch
---

With `autoRedact`, a secret in the query of a URL that was joined or escaped badly is masked. For `/cb??token=abc`, `/cb?page=1&amp;token=abc` and a name with a space around it, such as `&%20token=abc`, the token was logged in clear in the request URL when `logQueryParams` is on, and in a `query` object that your own code logs.
