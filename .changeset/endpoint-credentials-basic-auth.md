---
'logixlysia': patch
---

An adapter endpoint URL with a user name and password, such as `https://user:token@host`, now sends them as a Basic `Authorization` header and leaves them out of the request URL. On Node every batch to such a URL used to fail, with the password in the error message. An `Authorization` header the adapter already sends, such as Loki's from `LOKI_USERNAME` and `LOKI_PASSWORD`, still wins.
