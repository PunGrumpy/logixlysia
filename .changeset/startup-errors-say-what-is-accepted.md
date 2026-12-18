---
'logixlysia': patch
---

A startup error about `logRotation` or `preset` now names the option and what it accepts, for example `logRotation.maxSize must be a positive number of bytes or a size such as '10m'`. A numeric string for `maxFiles` such as `'10'` now explains that a string is read as a duration and that a count is the number `10`, and an unknown `preset` lists the valid names.
