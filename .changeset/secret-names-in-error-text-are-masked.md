---
'logixlysia': patch
---

With `autoRedact`, a secret that error text quotes as `name=value` or as a JSON string is now masked. `invalid dsn host=db password=abc` is logged as `invalid dsn host=db password=[REDACTED]`, and `upstream 400 body: {"client_secret":"abc"}` as `upstream 400 body: {"client_secret":"[REDACTED]"}`. A quoted value is masked whole, also in a connection string such as `Server=db;Password="a b";Encrypt=true`. This covers the `message` and `stack` of an error, of its causes and of the errors an `AggregateError` holds, an `error` or `err` in the context of a log call, and the message of a line that carries an error: a thrown one, one under those two names, or an `Error` object under any other context key. It uses the built-in key names and your `redactKeys`. Other messages and context values are masked as before.

A JSON number or list, and `name: value` outside JSON such as `{ password: 'abc' }`, are not masked. Neither are the other fields of an error, such as `detail` or `why`, which are checked like any other value.

Sentences such as `password: must be at least 8 characters` stay readable, and so do SQL parameters written `$1` or `:name` and literals, as in `password = $1`, `token = :token`, `hasPassword=true` and `password=None`. An empty value in a quoted string, as in `GET "/cb?token=" failed`, leaves the rest of the line as it is. In JSON any text after such a name is masked, so a validation message such as `{"token":"is required"}` is logged as `{"token":"[REDACTED]"}`.
