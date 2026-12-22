---
'logixlysia': patch
---

`geoEnricher` now reads Cloudflare's city names as UTF-8. Cloudflare sends `cf-ipcity` as raw UTF-8 bytes, so `São Paulo` was logged as `SÃ£o Paulo` and `กรุงเทพ` was unreadable. A dashboard that groups by `geo.city` will see the correct names as new values. City names from Vercel and Netlify are decoded as before. A Cloudflare or Vercel name longer than 128 characters is no longer cut in the middle of a surrogate pair, such as an emoji.
