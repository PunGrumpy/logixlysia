---
'logixlysia': patch
---

Setting only `slowThreshold` above 1000, or only `verySlowThreshold` below 500, no longer prints a duration in green with the `⚡ slow` badge. The threshold you did not set now follows the one you set. Setting both still throws at startup when `slowThreshold` exceeds `verySlowThreshold`.
