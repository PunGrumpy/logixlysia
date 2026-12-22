---
'logixlysia': patch
---

`autoRedact` and `redactKeys` no longer slow down on the text of an error that quotes a long query. The time grew with the square of the text, so a 32 KB body quoted in a thrown error could block the process for about two seconds.
