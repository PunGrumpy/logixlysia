---
'logixlysia': patch
---

With the plugin mounted on the app, a request had no access line when a hook read the first value of a returned generator and then answered with something else. It now has one, with the status the client got.
