---
'logixlysia': patch
---

A `redactKeys` that is not an array of strings and a `customLogFormat` that is not a string are now rejected when the plugin is created, with an error that names the option. Before, `redactKeys: 'name'` started normally and then every log line failed to format and was lost, and the other cases threw a `TypeError` that named no option.
