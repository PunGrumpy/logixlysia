---
'logixlysia': patch
---

With `autoRedact`, a number under a secret name in JSON that an error quotes is masked like a string: `billing said 422 to {"cvv":735}` kept the card code. A pair such as `password=abc` is now also masked in the `why`, `internal` and `detail` of an error. It was masked in `message` and `stack` only. The detail that Postgres writes for a duplicate key, `Key (token)=(abc123) already exists.`, is another shape and is still logged as it is.
