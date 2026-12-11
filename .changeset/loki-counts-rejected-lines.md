---
'logixlysia': patch
---

When Loki stores most of a push and answers `400` for some of its lines (a line over `max_line_size`, or a timestamp too old or too new), the Loki transport now reports only those lines, as `onDropped({ count, reason: 'rejected' })` and an `onError` naming the count, and `flush()` resolves. Before, it reported the whole batch as `send-failed` and rejected `flush()`, though Loki had stored the rest. Loki's own message joins the `onError` only with `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS=1`, as for any other error body. Other `400` answers, such as label errors, still fail the batch. The count assumes Loki 2.9 or later.
