---
'logixlysia': patch
---

An app that handles one `Request` object several times at once, or again from one of its own hooks or handlers, now keeps the runs apart. Each has one line, with its own status, context, duration and request ID, and the lines that its handler writes have that ID too. Before, a run could lose its line, or show what belongs to another one. The same holds for an app that hands its `Request` to another app that logs, also when both use one plugin. With one plugin in both on Elysia 1.x, `store.logger` can still write to the request of the other app just after that one failed, if the other app runs with `aot: false` or has the plugin inside `group()` or `guard()`. `log` does not.
