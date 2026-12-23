---
'logixlysia': patch
---

`autoRedact` now masks an IPv6 address used as the host of a URL, as in `http://[2001:db8::1]/`, and an email in a `mailto:` URL object. Both were written as they came, because the URL setters ignore the value the mask assigned.
