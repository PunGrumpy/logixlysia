---
'logixlysia': patch
---

`autoRedact` now finds a sensitive word in a key joined by `.`, `[ ]`, `:` or a space, so fields such as `user.password`, `user[password]`, `db.password`, `http.request.header.authorization`, `auth.token` and `aws:secret` are masked instead of written in clear text. The same applies to query-string names such as `?user[password]=…` or `?user.password=…`. Names you list in `redactKeys` are still compared as whole names, so a dotted entry still matches only a key spelled exactly that way.
