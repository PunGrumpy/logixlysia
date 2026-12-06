---
'logixlysia': patch
---

A path glob that ends in `/**` now also matches the path before it, so `/assets/**` covers `/assets` as well as everything under it. An `exclude` or `accessLine.exclude` such as `['/assets/**']` now also hides `/assets`, and an `include` or `sampling.tail.paths` such as `['/api/**']` now also covers `/api`. Before, the base path itself fell outside the glob.
