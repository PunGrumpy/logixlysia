---
'logixlysia': patch
---

The console no longer prints an error again when its `cause` leads back to it, as in `error.cause = error`. It printed such an error up to three more times.
