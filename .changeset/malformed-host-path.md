---
'logixlysia': patch
---

A client that sends a `Host` header no URL can have, such as `x:99999` or `a%zz`, is now logged like any other. The console and the log file showed the whole URL as its path, the query string included even though `logQueryParams` was off. `logFilter` and the sampling globs were matched against that text, so the request had a line under `exclude: ['/health']` and none under `include: ['/api/**']`.
