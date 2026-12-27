---
'logixlysia': patch
---

On Bun 1.5, a `HEAD` request for a returned `Bun.file()` is logged with the status the client got. A missing file was logged as a `200` without an error while the client got a `404`, and a part of a file was logged as a `200` instead of a `206`.
