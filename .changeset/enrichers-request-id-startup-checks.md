---
'logixlysia': patch
---

An `enrichers` value that is not an array, an entry that is neither a function nor an object with function-valued `request` and `response` properties when provided, and a `requestId.generator` that is not a function now throw when the plugin is created. A `null` entry used to crash with a bare `TypeError`, other bad entries were skipped without a word, and a bad generator was reported on every request.
