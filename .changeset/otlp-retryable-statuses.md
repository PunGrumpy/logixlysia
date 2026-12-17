---
'logixlysia': patch
---

The OTLP and HyperDX adapters and the PostHog Logs transport now retry only the statuses the OTLP specification allows: `408`, `429`, `502`, `503` and `504`. A `500`, a `501` from a collector with no logs pipeline, or any other error status fails the batch on the first answer instead of sending it again, so a batch is no longer stored twice after a `500` that followed a partial write.
