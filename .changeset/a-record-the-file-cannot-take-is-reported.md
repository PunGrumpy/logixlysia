---
'logixlysia': patch
---

A record that cannot be turned into a line for the log file, such as one with a getter that throws, now reaches `onError` with `sink: 'format'`. It was left out of the file without a report, and with the console off it was gone altogether.
