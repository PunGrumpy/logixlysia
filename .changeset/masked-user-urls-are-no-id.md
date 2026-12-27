---
'logixlysia': patch
---

A user id that is a `URL` object is no longer sent as the user's id when an email in its query was masked, or when it is a `mailto:` URL. The mask is percent-encoded in a URL, so it was not seen, and Datadog, PostHog and Sentry took every such user for one person.
