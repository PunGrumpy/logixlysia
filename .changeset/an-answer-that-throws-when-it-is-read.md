---
'logixlysia': patch
---

A handler can return an object whose `next` getter throws while an `onAfterHandle` or `mapResponse` hook of the app answers in its place. The plugin read that getter first, and the client got a `500`. It now gets the answer of the hook.
