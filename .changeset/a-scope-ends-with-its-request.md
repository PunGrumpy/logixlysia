---
'logixlysia': patch
---

With `useAsyncLocalStorage: true` and the plugin inside `group()` or `guard()`, `useLogger()` on Bun before 1.4 could return the logger of another request. A hook registered after the plugin then wrote its line into a request that was still running, and so did a timer that belongs to no request. Both now get the logger that writes nothing, as documented. In code that awaits one `app.handle()` after another, as a test does, such a hook can still get the logger of the request before. The request context page tells when. A request that a client sent while the entry file still waited at a top-level `await` also ended the whole process with a segmentation fault, and no longer does. An entry file that waits for its own `app.handle()` at the top level still ends that way: call it from a function that the file does not wait for.
