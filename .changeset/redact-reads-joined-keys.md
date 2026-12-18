---
'logixlysia': patch
---

`autoRedact` now checks the last part of a key joined by `.`, `[ ]` or `:`, ignoring a trailing index, as a key of its own. Fields such as `user.password`, `payment[cvv]`, `user.session_id`, `http.request.header.cookie`, `http.request.header.authorization` and `token[0]` are masked instead of written in clear text, while a sensitive word earlier in the key, as in `k8s.secret.name` or `jwt.alg`, does not mask it. The same applies to query-string names such as `?user[password]=…` or `?user.password=…`. Names you list in `redactKeys` are still compared as whole names, so a dotted entry still matches only a key spelled exactly that way.
