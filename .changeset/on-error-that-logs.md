---
'logixlysia': patch
---

An `onError` hook in the plugin's `config` that logs with the plugin's own logger no longer calls itself without end. When the sink that had failed also failed for the line of the hook, the hook was called again and logged again. A wrong log path or a full disk turned one line into thousands a second, and a transport whose `log()` rejects at once kept the server from answering at all. A failure of a line that the hook logs now goes to stderr, at most once every five seconds, also when an adapter loses that line in a flush or a close. That holds for every line from work that the hook started. The `onError` option of a batching transport is not covered: forwarded to a hook that logs to the same transport, it still calls the hook after each send that fails.
