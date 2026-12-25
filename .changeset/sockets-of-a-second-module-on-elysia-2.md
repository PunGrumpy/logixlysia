---
'logixlysia': patch
---

On Elysia 2, the access line of a WebSocket route in a second module that mounts its own plugin came from the plugin of the first module, without what the hooks of the route had told `log`. A second one followed once the socket got a message. The request now has one line, from the plugin of its own module.
