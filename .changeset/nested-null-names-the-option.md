---
'logixlysia': patch
---

A `null` for `logRotation.maxSize`, `logRotation.interval` or `logRotation.maxFiles` still throws at startup, and the error now names the option and what it accepts. It read `null is not an object (evaluating 'value.trim')`. A level in `sampling.head` that is `undefined` counts as left out, as its type allows. It threw.
