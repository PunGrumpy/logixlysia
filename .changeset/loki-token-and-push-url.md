---
'logixlysia': minor
---

The Loki adapter sends a `password` set without a `username` as `Authorization: Bearer <password>`, for a Loki behind a token gateway; before, it sent no credentials. A `url` that already ends in `/loki/api/v1/push` is used as it is instead of getting the path appended a second time.
