---
'logixlysia': minor
---

`deploymentEnricher()` now finds the commit on Railway (`RAILWAY_GIT_COMMIT_SHA`) and Render (`RENDER_GIT_COMMIT`), and the region on Railway (`RAILWAY_REPLICA_REGION`), without options. The new variables are read last, so an option or a variable it already read still wins. Render documents no region variable, so pass `region` there.
