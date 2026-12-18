---
'logixlysia': patch
---

`autoRedact` now reads a run of capitals before a word as a word of its own, so a key name that starts with an acronym is checked by its words. Fields such as `DBPassword`, `JWTSecret`, `XSRFToken`, `IDToken` and `SSHPrivateKey` are masked instead of written in clear, in records, query names, headers and `store.pino`, the same as `dbPassword` and `jwtSecret` always were. A `redactKeys` entry is read the same way, so `db_host` now also matches `DBHost`.
