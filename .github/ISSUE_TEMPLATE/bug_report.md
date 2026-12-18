---
name: Bug report
about: Create a report to help us improve
title: ''
labels: bug
assignees: ''
---

**What happened** A clear description of the bug, and what you expected instead.

**Minimal reproduction** The `logixlysia({...})` call and the route that triggers it:

```ts
import { Elysia } from 'elysia'
import { logixlysia } from 'logixlysia'

new Elysia().use(logixlysia({})).get('/', () => 'ok')
```

**Versions**

- logixlysia:
- Elysia:
- Bun or Node (run `bun --version` or `node --version`):
- OS (optional):

**Log output or error** Paste the output or stack trace.

Remove secrets such as tokens, passwords and API keys from your config and logs before pasting.
