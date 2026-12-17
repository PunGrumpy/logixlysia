---
'logixlysia': patch
---

A Datadog log over 1 MB with thousands of fields no longer blocks the process while it is trimmed: the fields to leave out are worked out from their sizes, so the log is serialized a few times instead of once per field. `logixlysiaTrimmedFields` names at most 50 fields, followed by an entry such as `... and 1930 more`; the `onError` report still gives the full count.

A Datadog request now holds at most 1000 logs, Datadog's documented limit, even when `maxEntriesPerRequest` is set higher.
