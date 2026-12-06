---
'logixlysia': patch
---

`withRedaction` without an `onError` option no longer loses failures silently. A model that cannot load, a model call that rejects, or a wrapped transport whose `log()` rejects is now written to stderr, at most one line every five seconds, as every other transport already does.
