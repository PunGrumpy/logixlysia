---
'logixlysia': patch
---

On Elysia 1.x with `aot: false`, an error next to an `onError` hook that awaits was logged as `ERROR` with status `200`, whatever the client got, and a thrown `status()` as a success. When the hook came before the plugin and did not answer, a second line followed. Such a request now has one line, with the status that Elysia sends when the hook does not answer. Inside `guard()`, an error next to an awaiting hook that does not answer had two lines as well, and now has one.
