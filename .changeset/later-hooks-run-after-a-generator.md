---
'logixlysia': patch
---

On Elysia 2, an `afterHandle` hook registered after the plugin now runs when a handler returns a generator, as it does without the plugin. The plugin answered its own hook with a wrapped generator, and Elysia 2 skips the hooks that follow one with an answer. When such a hook sends an event stream in place of an `sse()` generator, the request now also gets its access line.
