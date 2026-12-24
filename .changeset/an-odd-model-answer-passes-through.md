---
'logixlysia': patch
---

`aiMiddleware` gives your app whatever the model returned. An answer with a part that is not an object, such as `null` from a broken gateway, made the model call or its stream fail inside the middleware.
