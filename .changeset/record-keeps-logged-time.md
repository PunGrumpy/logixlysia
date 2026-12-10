---
'logixlysia': minor
---

A line replayed by tail sampling, and a record sent through `withRedaction`, used to be stamped with the moment it was written, which collapsed a failing request's trail onto its last instant. They now carry the time they were logged on the console, in the file and in every adapter. Custom transports receive that time as an optional fourth argument, `{ time }`. A record captured by `createMemoryTransport` carries it as `timestamp`.
