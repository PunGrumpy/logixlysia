---
'logixlysia': minor
---

The user ID you merge with `log.mergeContext({ userId })` now reaches more backends under their own user attribute: the Sentry transport sends it as the `user.id` log attribute, the Datadog transport as `usr.id`, and the OTLP and HyperDX transports, with `semanticConventions: true`, as `user.id`. A number is sent as a string. `context.userId` is still sent as before, and a record that already has `user.id` (Sentry, OTLP) or `usr` (Datadog) keeps its own value. If you snapshot a Sentry or Datadog payload, it now has the extra key when a user ID is set.
