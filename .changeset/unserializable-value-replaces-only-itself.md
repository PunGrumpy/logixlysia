---
'logixlysia': patch
---

A logged value that cannot be serialized, such as an object whose `toJSON` or getter throws, is now replaced by `"[Unserializable]"` in its own place. Before, without `autoRedact`, it replaced the whole JSON console line, the whole `context` of a transport record, or dropped the text console line, and after `mergeContext` it did so for every later line of the request. Values that serialize are written as before.
