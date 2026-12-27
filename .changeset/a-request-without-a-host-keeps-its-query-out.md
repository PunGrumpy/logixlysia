---
'logixlysia': patch
---

An HTTP/1.0 request without a `Host` header, as some health checks send, was logged on the console and in the log file with its whole query string even though `logQueryParams` was off. Its path was also matched against `logFilter` and the sampling globs with the query still on it. The query is now cut off as for any other request.
