---
'logixlysia': minor
---

`autoRedact` now masks API keys with a well-known prefix and PEM private key blocks wherever it redacts a string: GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`), npm tokens (`npm_`), Anthropic and OpenAI project keys (`sk-ant-`, `sk-proj-`), Stripe live keys (`sk_live_`, `rk_live_`), Slack tokens (`xoxa-`, `xoxb-`, `xoxp-`, and `xapp-` followed by a digit and `-`), AWS access key ids (`AKIA`, `ASIA`), and every block whose header line ends in `PRIVATE KEY-----`. A private key header with no end line masks the rest of the string. Keys and private key blocks are masked before `redactPatterns` run, so a pattern that matches a piece of a key cannot leave the rest of it in the log. An upstream error message that quotes the key it was given no longer puts that key in the logs. A `Bearer` or `Basic` credential that runs into a masked value, and a JWT whose signature starts with a key, are now masked whole.
