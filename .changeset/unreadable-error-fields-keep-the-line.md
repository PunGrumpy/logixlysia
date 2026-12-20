---
'logixlysia': patch
---

An error with a field that cannot be read, such as a `cause` that is a revoked Proxy or a `stack` getter that throws, is now logged with `[Unserializable]` in that field. Before, the whole error line of the request was lost and only a `format` failure was reported.
