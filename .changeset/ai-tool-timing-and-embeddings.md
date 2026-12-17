---
'logixlysia': minor
---

`logixlysia/ai` exports `aiTelemetry(log)`, an AI SDK telemetry integration. Pass it as `telemetry: { integrations: [aiTelemetry(log)] }` and the request's `ai` context gains `tools`, with each tool's name, `durationMs`, `ok` and, when it threw, the error's name and message, and `embeddingTokens`, the tokens of every `embed` and `embedMany` call. Tool inputs and outputs are not recorded. Before, the line named the tools the model asked for but not how long they ran or whether they failed, and embedding calls left no trace.
