---
'logixlysia': patch
---

`log.error(new String('text'))` logs the text. It logged `Non-Error object` with the source of the string's own `link` method as the link of the error.
