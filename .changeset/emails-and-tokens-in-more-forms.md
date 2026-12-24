---
'logixlysia': patch
---

`autoRedact` now masks an email address with letters outside ASCII, such as `josé@example.com` or `info@müller.de`, an encrypted JWT with five parts, and an unsecured JWT with no signature. A JWT right after an `@` is masked whole; the end of its signature stayed in the log. One percent escape that is not valid in a URL path no longer turns off masking for the rest of its segment.
