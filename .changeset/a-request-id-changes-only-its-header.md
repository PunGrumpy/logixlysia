---
'logixlysia': patch
---

With `requestId` on, as in the `prod` preset, a client now gets the answer your app gives, with only the id header added. Elysia builds a new `Response` from the one a route returns as soon as a header is set outside of it, and the plugin set one. So `new Response('hi')` lost its content type and a browser downloaded it, a part of a file became the whole file on Bun before 1.4, an answer with several `set-cookie` headers kept only the last one on Node, and a body that came from `fetch()` was read as text, which broke images and other binary files. This needs the plugin mounted on the app, and no other header set through `set.headers`, as a CORS plugin does. With one, with `aot: false`, or inside `group()` or `guard()`, only a body from `fetch()` that a handler, a `beforeHandle` or a mounted app returns stays intact, and not even that behind a setup plugin on Elysia 1.x. The request ID page lists what else changes there.
