---
'logixlysia': patch
---

An adapter whose endpoint answers with a redirect, such as a `301` or a `308` from a proxy that moves `http://` to `https://`, now fails the batch after one request with `[logixlysia] <adapter> transport: HTTP 308, a redirect, which is not followed`. Before, it sent the batch three times with a wait between tries and then reported a network failure, the same message as a DNS or TLS error. Redirects are still never followed, so credentials cannot be forwarded to another host, and the error leaves out the `Location`.
