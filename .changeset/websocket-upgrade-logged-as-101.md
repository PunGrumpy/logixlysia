---
'logixlysia': patch
---

The HTTP line for a WebSocket upgrade that succeeds now logs status `101`, the status the client got. Before, it logged `200`, so upgrades were counted as ordinary successful requests. A refused upgrade keeps its `400`, and other requests are unchanged.
