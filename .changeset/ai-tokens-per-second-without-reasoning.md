---
'logixlysia': patch
---

`ai.tokensPerSecond` no longer counts reasoning tokens. The rate is measured from the first text to the end of the stream, but it divided all output tokens by that time, and a reasoning model makes most of its tokens before the first text. A stream with 2,000 reasoning tokens and then 20 text tokens in 200 ms was logged as about 10,000 tokens per second and is now logged as 100. The number drops for reasoning models, so adjust any alert or chart built on it. It is left out when the provider reports no tokens besides reasoning, and it is unchanged for a call with no reasoning tokens. `ai.outputTokens` and `ai.reasoningTokens` stay as they were.
