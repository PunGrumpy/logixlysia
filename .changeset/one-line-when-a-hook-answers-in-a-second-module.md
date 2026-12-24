---
'logixlysia': patch
---

A request that a `derive`, a `resolve` or an earlier `onError` answers in a module that mounts its own plugin now has one line and not two. The plugin of that module writes it, with the status and the request ID the client got. The line of a request that ends before that plugin sees it, such as one with a body that does not parse, now has that ID too, and the fields the plugin's enrichers read from the request. With `aot: false`, an error that an `onError` answered with a `Response` is now logged with the status of that `Response` and not with `200`. A `Request` object that such an app handles again, as a retry can do, has one line each time.
