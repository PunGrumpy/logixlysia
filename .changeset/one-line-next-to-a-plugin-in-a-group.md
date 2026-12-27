---
'logixlysia': patch
---

An app can have one plugin inside a `group()` or `guard()` and another in a module after it. Every request of the group then had two access lines, one from each plugin, and on Elysia 2 every request of the app had two. Each request now has one line, from the plugin of its own route.
