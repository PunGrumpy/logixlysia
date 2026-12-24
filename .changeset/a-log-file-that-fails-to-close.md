---
'logixlysia': patch
---

A log file that fails to close, as a network disk does after a write it lost, is now reported to the `onError` of the app that wrote it, with `sink: 'file'`. `flushLogixlysia(options, { close: true })` dropped that error, while a transport that failed to close was reported.
