---
'logixlysia': patch
---

`redactKeys` fails loudly where it cannot work. An empty entry, as a trailing comma in an environment variable gives, now throws `invalid redactKeys config` at startup instead of a pino error, and a key with a quote or bracket in it no longer crashes the app. A `redactKeys` list without `autoRedact: true` masks nothing, as before, and now prints a warning once at startup.
