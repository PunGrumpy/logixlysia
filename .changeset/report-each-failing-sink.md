---
'logixlysia': patch
---

With no `onError`, every transport that fails is named on stderr. The limit of one report every five seconds was shared, so of two transports that failed on every line only the first was ever printed. Each transport and each phase of an enricher now has its own limit, and so has the log file of each plugin in an app.
