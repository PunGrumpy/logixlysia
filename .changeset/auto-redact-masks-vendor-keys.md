---
'logixlysia': minor
---

`autoRedact` now masks API keys with a well-known prefix and PEM private key blocks wherever it redacts a string: GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`), npm tokens (`npm_`), Anthropic and OpenAI project keys (`sk-ant-`, `sk-proj-`), Stripe live keys (`sk_live_`, `rk_live_`), Slack tokens (`xoxb-`, `xoxp-`, `xoxa-`, and app-level tokens such as `xapp-1-`) and AWS access key ids (`AKIA`, `ASIA`). An upstream error message that quotes the key it was given no longer puts that key in the logs.
