---
'logixlysia': patch
---

With `autoRedact` on, keys named `signature` or ending in `signature` (such as `X-Amz-Signature` and `X-Goog-Signature`), `sig`, and the session cookie names `sessionid`, `jsessionid` and `phpsessid` are now masked, so a presigned or SAS URL no longer reaches the log with its signature. In a logged string that holds a `?`, for example an upstream error message that quotes the URL it fetched, the value of each `name=` pair after `?`, `&` or `;` is now masked when the name is sensitive, by the same names and `redactKeys` as the request URL. This includes a URL nested in another parameter's value, as in `/login?next=/cb?token=abc`.
