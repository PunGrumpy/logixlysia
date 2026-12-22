---
'logixlysia': patch
---

An error with a 4xx status that you log yourself, such as `log.error(new HttpError(404, 'no user'))`, no longer opens an issue in Datadog Error Tracking. The Datadog adapter added `error.kind` to every `error` record, and Error Tracking opens an issue for any error log that has it. It now leaves `error.kind` out when the record's `status`, or else the error's own, is 400 to 499, which are statuses the Sentry adapter keeps out of Issues too. The log itself is still sent as `error`, and a plain object logged with its own `kind` or `stack` keeps it and still opens an issue.
