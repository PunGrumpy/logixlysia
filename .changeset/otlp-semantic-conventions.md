---
'logixlysia': minor
---

The OTLP and HyperDX transports take `semanticConventions: true` to also send OpenTelemetry semantic-convention attributes, such as `http.request.method`, `url.path`, `http.response.status_code`, `exception.type` and `gen_ai.usage.input_tokens`, next to the usual ones, so a backend's HTTP, error and LLM views fill in. Nothing is renamed, and without the option the records are sent exactly as before.
