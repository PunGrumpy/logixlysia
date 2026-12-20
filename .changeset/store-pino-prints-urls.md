---
'logixlysia': patch
---

With `autoRedact` on, `store.pino` no longer throws when a logged object holds a `URL`. Before, `store.pino.info({ target: new URL('https://example.com') })` threw a `TypeError` into the handler. The URL is printed as its text, with a password or token in it masked.
