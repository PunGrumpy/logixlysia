---
'logixlysia': patch
---

An option with a misspelled name, or one written beside `config` instead of in it, is now named in a `console.warn` at startup with the option it resembles. It was ignored without a word, so `config: { autoRedacted: true }` or `logixlysia({ autoRedact: true })` left passwords in the log. An instance of a class is not checked, since it has fields of its own. Nor is a field beside a `requestId.generator` or `sampling.tail.keep`, which can read it, unless its name resembles an option. A string, a number, an array or `true` in place of the options or of `config` now throws a `TypeError`. `false`, `0`, `NaN` and an empty string still count as unset, as `process.env.LOGS && { … }` can give one of them. `logixlysia(null)` threw the text of a JavaScript error, and now throws the same `TypeError` as the others.
