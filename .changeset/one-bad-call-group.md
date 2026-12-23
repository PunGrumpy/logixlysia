---
'logixlysia': patch
---

`withRedaction` drops and reports only the record whose `withCallGroup` returned nothing. Every record after it was lost without a report, and on Node the process could exit.
