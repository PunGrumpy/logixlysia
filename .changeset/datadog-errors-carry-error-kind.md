---
'logixlysia': patch
---

The Datadog adapter now sends `error.kind`, the error's name, on every `error` record. Datadog Error Tracking only picks up an error log that has `error.kind` or `error.stack`, so errors without a stack, such as `throw status(500, 'Order failed')` or a thrown value that is not an `Error`, now appear in Error Tracking, and errors with a stack get a type there. A team with monitors on Error Tracking may see new issues. A `kind` you set on the error yourself is kept, and 4xx responses still stay out of Error Tracking.
