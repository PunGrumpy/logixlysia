---
'logixlysia': patch
---

A wrong type inside `sampling`, `logRotation` or `logFilter.accessLine` now throws when the plugin is created, with an error that names the option. `sampling: 0.1`, `logRotation: '10m'`, `logRotation: { compress: 'true' }` and `accessLine: ['/health']` were accepted and did nothing, and `maxSize: true` failed with an unclear `trim is not a function`. An array in place of an object throws as well. `false` still turns `sampling`, `sampling.head`, `sampling.tail` and `logRotation` off, but `logFilter.accessLine: false` throws, because it never turned the access lines off.
