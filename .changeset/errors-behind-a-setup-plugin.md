---
'logixlysia': patch
---

An app can mount the plugin through a setup plugin, as in `app.use(new Elysia({ name: 'setup' }).use(logixlysia()))`. The line of an error in one of its routes then had the status and nothing else. It now has the message, the error with its stack, and the `code`, also when the `onError` of the app answers it. The line of a generator is now written when its body ends, with the duration and the context of the whole stream, and `useLogger()` works in that body. A `404`, a body that does not parse, and on Elysia 1.x some failures of files and generators still have a line without a reason. The usage page has a section on setup plugins with the list.
