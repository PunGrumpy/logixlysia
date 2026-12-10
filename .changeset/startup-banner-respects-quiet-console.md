---
'logixlysia': minor
---

The startup banner is now off by default when `consoleFormat` is `'json'`, `useTransportsOnly` is `true` or `disableInternalLogger` is `true`, as it already was under `preset: 'json'` and `preset: 'prod'`. Before, these settings still printed the startup message to stdout, by default 8 lines of box-drawn text, when the server started, which a log shipper reading one JSON object per line could not parse. Set `showStartupMessage: true` to keep the banner with any of them.
