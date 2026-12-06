---
'logixlysia': patch
---

A `timestamp` that is not an object, or a `timestamp.translateTime` that is not a string, is now rejected when the plugin is created, with an error that names the option. Before, `timestamp: 'yes'`, `5` or `null` was ignored without a word and printed the full ISO time, and `timestamp: { translateTime: true }` dropped every request line and printed "failed to build a log record" to stderr instead.
