---
'logixlysia': patch
---

Interval rotation goes on after the clock of the machine is set back. The live file was not rotated until the clock passed its creation time again, so a clock set back two days gave two days of lines in one file. Now at most one rotation is late.
