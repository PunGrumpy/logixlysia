---
'logixlysia': patch
---

A `transports` value that is not an array, or an entry without a `log` function, is now rejected when the plugin is created, with an error that names the entry. Before, the app started and every log call failed with `transport.log is not a function`.
