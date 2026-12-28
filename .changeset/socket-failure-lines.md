---
'logixlysia': patch
---

A hook of a `.ws()` route that fails without `wrapWs`, and a socket message that does not match the route's schema, now get a log line with the plugin mounted on the app. They had none, and on Elysia 1.4 the client gets no reply to such a message either. With `aot: false`, inside `group()` or `guard()`, and in sibling modules, the line said `GET` with a `500` or `422` that no client was sent. It now says `WS` without a status, and a second message that fails with the same error object gets a line too. An `open` hook that fails at once has such a line next to the `101` of the upgrade, which was an `ERROR` with its error before. `disableWebSocketLogging` does not turn these lines off: with it, a `wrapWs` hook that throws now gets an `ERROR` line and a message that does not match a `WARNING` line. `logFilter` hides them.
