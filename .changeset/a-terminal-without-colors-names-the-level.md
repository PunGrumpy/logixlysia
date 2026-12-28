---
'logixlysia': patch
---

A terminal without colors, as with `TERM=dumb`, `FORCE_COLOR=0` or `--no-color`, now shows the level of a line as a word. The line had only the fox, whose background color says the level, so an `INFO` line could not be told from a `DEBUG` or `WARNING` one.
