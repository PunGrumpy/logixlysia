---
'logixlysia': patch
---

A handler that throws a `Response`, such as `throw new Response('Forbidden', { status: 403 })`, used to be logged as an error, with the message `Non-Error object` and a bogus `error` payload for transports. It is now logged like a returned response: the response's status and level, and no `error`.
