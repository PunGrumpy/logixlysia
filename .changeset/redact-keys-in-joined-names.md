---
'logixlysia': patch
---

A name in `redactKeys` is now masked at the end of a joined key, as the built-in names are. With `redactKeys: ['nationalId']`, the values of `user[nationalId]` in a form or a query, of `user.nationalId` and of the SQL parameter `$nationalId` were logged in clear beside a masked `user[password]`. This covers flattened telemetry keys too: a plain `name` now also masks `service.name`, and a plain `id` masks `trace.id`. To keep those, list the full key instead: an entry that holds a dot, such as `user.name`, still masks only a key written that way.
