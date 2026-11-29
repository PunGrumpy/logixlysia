---
'logixlysia': patch
---

The file sink now keeps writing until a whole batch is in the log file, and reports the write as failed when the file accepts no more bytes. Before, a write that stored only part of a batch, as a filling disk can, left a cut line in the file and was reported as a success.
