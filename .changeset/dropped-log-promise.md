---
'logixlysia': patch
---

A transport of your own that calls an adapter's `log()` and does not return its promise no longer ends a Node server when the vendor is down. The example in the PostHog docs was such a transport, and now returns the promise. Return it in yours too: `config.onError` then hears of a full batch that could not be sent, and without it only the adapter's `onDropped` does.
