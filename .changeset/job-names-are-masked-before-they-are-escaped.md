---
'logixlysia': patch
---

With `autoRedact`, a secret after a line break or a tab in the name of a `runJob` or `log.fork` is now masked, and so is one that the length limit of the name cuts in two. The line of a fork also masks the path of its parent, in `parentRequest`, as the parent's own line does. An encoded address there, as in `/u/jo%40x.com`, was logged in clear.
