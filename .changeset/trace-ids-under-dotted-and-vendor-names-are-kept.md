---
'logixlysia': patch
---

With `autoRedact`, a trace or span id is no longer masked as a card number when its key is joined or belongs to a vendor. A decimal id that happens to pass the card check was kept under `trace_id` but masked under `dd.trace_id`, `trace.id`, `transaction.trace.id`, `trace.parent.id`, `x-datadog-trace-id` or `x-b3-traceid`, which broke the link from the log line to its trace. A card number under any other key, such as `order.id` or a `parent.id` on its own, is still masked, and `redactKeys` and `redactPatterns` still apply to an id.
