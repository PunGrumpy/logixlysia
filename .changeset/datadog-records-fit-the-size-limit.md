---
'logixlysia': minor
---

The Datadog adapter keeps each log under Datadog's 1 MB limit. Datadog accepts a larger log with a 2xx response and then truncates or drops it, so the loss was never reported. A log over the limit now loses its largest fields first, names them in `logixlysiaTrimmedFields`, has its message cut only when that is not enough, and is reported once through `onError`.
