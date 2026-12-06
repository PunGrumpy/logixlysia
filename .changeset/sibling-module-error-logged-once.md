---
'logixlysia': patch
---

An error in a route of a second or later module that mounts its own plugin instance is now logged once. Before, a compiled app (the default, `aot: true`) built from sibling modules, each with `.use(logixlysia(...))`, got two lines for such an error: the real one, and an access line with an empty message from the first module's instance, which also went to the first module's transports. When the later module's filter or sampling leaves such an error out, the first module's instance no longer writes a line for it either. Two cases still get both lines, as before: an error that an `onError` registered before the later module's plugin answers, and an error thrown before that plugin's hooks run, such as a body that fails to parse or a failing `derive` registered earlier.
