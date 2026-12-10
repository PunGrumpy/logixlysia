---
'logixlysia': patch
---

With `autoRedact` on, keys named `signature` or ending in `signature` (such as `X-Amz-Signature` and `X-Goog-Signature`), `sig`, and the session cookie names `sessionid`, `jsessionid` and `phpsessid` are now masked, so a presigned or SAS URL no longer reaches the log with its signature. A query value is now masked by its name wherever a URL appears in a logged string, for example an upstream error message that quotes the URL it fetched, with the same names and `redactKeys` as the request URL.
