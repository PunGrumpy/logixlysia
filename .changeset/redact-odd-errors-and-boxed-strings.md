---
'logixlysia': patch
---

With `autoRedact`, logging an error whose `message` is not a string (some libraries set it to an object) or whose `message`, `name` or `stack` getter throws no longer loses the whole line to a format error. An object `message` is masked like any logged value and written as JSON text, and a getter that throws is written as `[Unserializable]`. A boxed string such as `new String('mail alice@example.com')` is now masked like the string it holds, where before it was written out unmasked. A boxed number or boolean is written as its value.
