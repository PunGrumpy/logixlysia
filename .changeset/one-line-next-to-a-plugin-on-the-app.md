---
'logixlysia': patch
---

A module can have its own plugin while the app uses another one after that module. An error thrown in a route of the module, or in a `derive` before its plugin, then had two access lines, one from each plugin. It now has one, from the plugin of the module.
