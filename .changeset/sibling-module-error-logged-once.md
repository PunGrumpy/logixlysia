---
'logixlysia': patch
---

An error thrown in a route of a second or later module that mounts its own plugin instance is now logged once. Before, apps built from sibling modules, each with `.use(logixlysia(...))`, got two lines with the same request id for every such error: the real one, and an access line with an empty message from the first module's instance, which also went to the first module's transports.
