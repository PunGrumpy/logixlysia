---
'logixlysia': patch
---

`autoRedact` now masks a field named `bearer`, which `@elysiajs/bearer` puts in the context, a name that ends in `cookie`, such as `sessionCookie`, and lists such as `passwords`, `clientSecrets` and `apiKeys`. An opaque token under one of these names was logged in clear. `tokens` keeps its value, because it is most often a count. A count under one of the new names, such as `apiKeys: 3`, is masked too.
