---
'logixlysia': patch
---

Sentry issues now get the right file name for two kinds of stack frame that have no function name. On Node an unnamed async frame, printed as `at async file:///app/server.mjs:6:40`, was sent with the file name `async file:///app/server.mjs`, and a frame in a folder such as `/my (old) app` was cut at the parenthesis. Neither path matched a source map or a source link. Sentry groups issues by their frames, so an issue with such a frame may show up once more as a new issue.
