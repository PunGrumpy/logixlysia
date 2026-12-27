---
'logixlysia': patch
---

The context tree on the text console now has a row for a `Map`, a `Set`, a `URL`, `Headers`, an empty object and any other value without fields of its own. It printed nothing for them, not even the key. A `Buffer` or a boxed string gets one row instead of one for each byte or letter, and a class with a `toJSON` shows what that returns, as every other sink already did, instead of its own fields.
