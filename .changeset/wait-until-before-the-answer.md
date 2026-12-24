---
'logixlysia': patch
---

`waitUntil` now gets its promise before the answer is out for a line that is written after it. With `aot: false`, with the plugin in `group()` or `guard()`, or with a plugin in each module, that is the line of an error, of a body that does not parse, or of a promise that a handler returns from only some of its branches. `waitUntil` used to be called just after the answer, and a platform that had frozen the function by then lost the line. In an app with a plugin in each module, `waitUntil` now also gets a promise for what a route logs through another module's instance, as `useLogger()` does.
