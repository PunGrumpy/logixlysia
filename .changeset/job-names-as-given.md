---
'logixlysia': patch
---

A `runJob` or `log.fork` name is written as you gave it. It was put through URL parsing, so `nightly sync` was logged as `/nightly%20sync`, a `?` or `#` was encoded, and `..` segments were resolved away. The text line, the JSON line, a transport record's `request.url` and a tail-sampling `paths` rule now all see the name as given.
