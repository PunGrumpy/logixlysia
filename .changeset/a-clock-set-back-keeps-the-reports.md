---
'logixlysia': patch
---

Failures are reported on stderr again after the wall clock was set back. The limit of one report every five seconds counted from the later time, so an hour's step back kept a broken log file, transport or redaction model quiet for an hour.
