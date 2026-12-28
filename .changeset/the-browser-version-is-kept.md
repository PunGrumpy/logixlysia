---
'logixlysia': patch
---

With `autoRedact`, as in the `prod` preset, `userAgentEnricher()` no longer logs `ua.browserVersion: '[REDACTED]'` for Chrome, Edge and Opera. They send a version such as `120.0.0.0`, which was taken for an IPv4 address. Such a value is now kept in any field or header whose name is `version` or ends in that word, such as `appVersion`. An address under any other name is still masked.
