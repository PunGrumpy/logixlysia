---
'logixlysia': patch
---

With `autoRedact`, a log line is no longer lost to a format error when it holds an odd value. An error whose `message` is not a string (some libraries set it to an object) has that message masked like any logged value and written as text. A `message`, `name`, `stack`, `code` or other field whose getter throws is written as `[Unserializable]`, and so is a Proxy that throws on every read, such as a revoked one; the rest of the line is kept. A boxed string such as `new String('mail alice@example.com')`, including one with its own `Symbol.toStringTag`, is now masked like the string it holds, where before it was written out unmasked. A boxed number or boolean is written as its value. An error's `name` is now scanned like its `message`, so a token or email in it is masked.
