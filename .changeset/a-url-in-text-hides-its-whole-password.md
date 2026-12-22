---
'logixlysia': patch
---

With `autoRedact`, a URL quoted in a message or an error now hides its whole password when the password holds a raw `@`. `postgres://app:p@REST@localhost:5432/db` was logged as `postgres://app:[REDACTED]@REST@localhost:5432/db` and is now logged as `postgres://app:[REDACTED]@localhost:5432/db`. The password behind a user name that holds an `@`, as in `postgres://ops@corp:…@localhost/db`, is masked too. Compact JSON with a port and an email, such as `{"url":"http://localhost:3000","code":500,"to":"a@x.io"}`, now loses only the email: the text from the port to the `@` was read as a password. A raw `/`, `?`, `#` or space still ends a password, so percent-encode those.
