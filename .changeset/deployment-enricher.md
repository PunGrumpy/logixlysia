---
'logixlysia': minor
---

New `deploymentEnricher()` in `logixlysia/enrichers`. It adds a `deployment` object with `environment`, `version`, `commit` and `region` to every request's context, read once at startup from its options or from `NODE_ENV`, `APP_VERSION`, the commit variables of GitHub Actions, Vercel and Cloudflare Pages, and the region variables of Vercel, AWS and Fly.
