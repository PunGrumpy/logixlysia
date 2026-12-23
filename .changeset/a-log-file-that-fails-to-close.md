---
'logixlysia': patch
---

A log file that fails to close, as a network disk does after a write it lost, is now reported to `onError` with `sink: 'file'`. `flushLogixlysia(options, { close: true })` and the plugin's own shutdown dropped that error, while a transport that failed to close was reported.
