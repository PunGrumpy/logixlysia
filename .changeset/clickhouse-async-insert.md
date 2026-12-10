---
'logixlysia': minor
---

The ClickHouse transport takes `asyncInsert: true` to use ClickHouse's asynchronous inserts, so the server batches small inserts instead of writing one part per batch, which makes "too many parts" less likely when many instances send logs. It waits for the server to write the data, so failed inserts are still reported; `waitForAsyncInsert: false` answers as soon as the data is queued instead. `asyncInsert: false` sends `async_insert=0`; with the option unset nothing changes and the server's setting applies.
