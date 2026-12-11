---
'logixlysia': patch
---

`aiMiddleware(log, { prices })` now checks and reads the price table each time it is called, as the docs say. Before, a table object was checked the first time it was seen and its rates were kept, so a rate you later changed in the same object was ignored and a bad rate you added was never rejected.
