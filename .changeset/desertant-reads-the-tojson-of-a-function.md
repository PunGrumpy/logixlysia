---
'logixlysia': patch
---

`withRedaction` shows the model what the `toJSON` of a function returns. It passed a function on as it was, and the JSON a transport writes then held that text in clear.
