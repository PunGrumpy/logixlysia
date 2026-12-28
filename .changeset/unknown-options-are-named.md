---
'logixlysia': patch
---

An option with a misspelled name, or one written beside `config` instead of in it, is now named in a `console.warn` at startup with the option it resembles. It was ignored without a word, so `config: { autoRedacted: true }` or `logixlysia({ autoRedact: true })` left passwords in the log. A string, a number, an array or `true` in place of the options or of `config` now throws a `TypeError`. `logixlysia(null)` threw the text of a JavaScript error, and now throws the same `TypeError` as the others.
